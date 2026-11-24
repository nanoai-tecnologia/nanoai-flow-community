import path from 'node:path';
import { ensureDir, writeText } from './fs.js';
import { truncateOutputs, normalizeDecisions, renderDecisions, receiptLine } from './receipt-format.js';
import { receiptLayout, appendReceiptLine } from './receipt-store.js';
import { headSha } from './git.js';
import { collectUsage, consumeUsageFile } from './usage.js';
import { harnessOf } from './harness.js';
import { failedCommands } from './failure-class.js';

// Receipt 1.1 (spec 005, RF-07..RF-12): additive over 1.0 — `issue`, `tier`,
// `usage`, `usageReason`, `usageWarnings`. `projectCommandsRun` and `headSha`
// stay: the verification gate reads them.
// Receipt 1.2 (spec 007, RNF-05): additive over 1.1 — `stateId`, the tree
// state the recorded check verified (RF-A4-1); null when the check gave none;
// `harness` (RF-A2-2, always), `autonomy` (RF-A7-2, with an issue) and
// `commands`, the failed commands with their `failureClass` (RF-A7-1).
// Spec 007 wave B, still additive on 1.2: `cached`, the command results the
// check reused from the result cache (RF-B1-4), and `checkpoint`, the last
// verified checkpoint of the issue (RF-B5-3).
export const RECEIPT_SCHEMA_VERSION = '1.2';

let lastStamp = '';
let sameStamp = 0;

// Sortable and unique within the process: two receipts in the same
// millisecond get a suffix instead of colliding in receipts.jsonl.
function stamp() {
  const base = new Date().toISOString().replace(/[:.]/g, '-');
  sameStamp = base === lastStamp ? sameStamp + 1 : 0;
  lastStamp = base;
  return sameStamp ? `${base}-${sameStamp}` : base;
}

function portable(value, root) {
  if (typeof value === 'string') return value.split(path.resolve(root)).join('<project-root>');
  if (Array.isArray(value)) return value.map((item) => portable(item, root));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, portable(item, root)]));
  return value;
}

function capabilitySummary(capabilities = {}) {
  return {
    doctor: capabilities.doctor ? { score: capabilities.doctor.score, level: capabilities.doctor.level, levelName: capabilities.doctor.levelName } : null,
    oracle: capabilities.oracle ? { score: capabilities.oracle.score, missing: capabilities.oracle.missing } : null,
    trace: capabilities.trace ? { configured: capabilities.trace.configured, status: capabilities.trace.status, summary: capabilities.trace.summary } : null,
    accept: capabilities.accept ? { configured: capabilities.accept.configured, status: capabilities.accept.status, summary: capabilities.accept.summary } : null
  };
}

function evidenceFiles(check, receiptId, layout) {
  const evidence = [];
  if (check.capabilities?.trace?.configured) evidence.push('TRACE.json', 'TRACE.md');
  if (check.capabilities?.accept?.configured) evidence.push('ACCEPTANCE.json', 'ACCEPTANCE.md');
  if (layout !== 'jsonl') evidence.push(`.nano/receipts/${receiptId}/checks.json`);
  if (layout !== 'dir') evidence.push('.nano/receipts/receipts.jsonl');
  return evidence;
}

function decisionFields(decisions) {
  const list = normalizeDecisions(decisions);
  return list.length ? { decisions: list } : {};
}

// Spec 007 fields of the summary: harness manifest, autonomy, failed commands,
// cached results and the checkpoint.
function measureFields(check, options) {
  const commands = failedCommands(check);
  return {
    harness: options.harness, ...(options.autonomy ? { autonomy: options.autonomy } : {}), ...(commands.length ? { commands } : {}),
    ...(check.cached?.length ? { cached: check.cached } : {}), ...(options.checkpoint ? { checkpoint: options.checkpoint } : {})
  };
}

const checkEntry = (item) => ({ name: item.name, status: item.status, message: item.message, ...(item.failureClass ? { failureClass: item.failureClass } : {}) });

function usageFields(info) {
  return { usage: info.usage, ...(info.usageReason ? { usageReason: info.usageReason } : {}), usageWarnings: info.usageWarnings ?? [] };
}

function buildSummary(root, check, options, receiptId, head, usageInfo, layout) {
  return {
    schemaVersion: RECEIPT_SCHEMA_VERSION, receiptId,
    ...(options.issue ? { issue: String(options.issue) } : {}), ...(options.tier ? { tier: options.tier } : {}), project: { name: path.basename(path.resolve(root)) },
    status: check.status, exitCode: check.status === 'passed' ? 0 : 1, createdAt: new Date().toISOString(),
    projectCommandsRun: check.projectCommandsRun === true, headSha: head, stateId: check.stateId ?? null,
    ...(check.affected ? { affected: check.affected } : {}),
    ...(options.role ? { role: options.role } : {}),
    capabilities: capabilitySummary(check.capabilities),
    checks: check.checks.map(checkEntry),
    evidence: evidenceFiles(check, receiptId, layout),
    ...measureFields(check, options),
    ...usageFields(usageInfo),
    ...decisionFields(options.decisions)
  };
}

async function writeFolder(root, summary, check) {
  const dir = path.join(root, '.nano/receipts', summary.receiptId);
  await ensureDir(dir);
  await writeText(path.join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  await writeText(path.join(dir, 'checks.json'), `${JSON.stringify(check, null, 2)}\n`);
  await writeText(path.join(dir, 'agent-decisions.md'), renderDecisions(summary.decisions ?? []));
  return dir;
}

// Layout jsonl (default): one compact line; dir: the 1.0 folder; both: both.
async function persistReceipt(root, summary, check, layout) {
  const dir = layout === 'jsonl' ? null : await writeFolder(root, summary, check);
  if (layout !== 'dir') await appendReceiptLine(root, receiptLine(summary, check));
  return dir;
}

// The receipt records a check it is handed (`options.check`); it never runs
// one. The caller runs `check` first (flow.receiptFlow, runtime /receipt via
// checks.receiptCheck), which keeps this module off the check's import closure
// (spec 006, CA-15) and makes "no check, no receipt" explicit.
export async function generateReceipt(root, options = {}) {
  if (!options.check) throw new Error('generateReceipt precisa de options.check: rode o check antes (checks.receiptCheck).');
  const raw = options.check;
  const check = portable(options.detail === 'full' ? raw : truncateOutputs(raw), root);
  const receiptId = stamp();
  const layout = await receiptLayout(root);
  const usageInfo = options.usageInfo ?? await collectUsage(root, { usageFile: options.usageFile, issue: options.issue, tier: options.tier, attempts: options.attempts });
  const harness = await harnessOf(root, { check, tier: options.tier });
  const summary = portable(buildSummary(root, check, { ...options, harness }, receiptId, await headSha(root), usageInfo, layout), root);
  const dir = await persistReceipt(root, summary, check, layout);
  if (summary.usage?.source === 'file') await consumeUsageFile(root);
  return { dir, summary, check };
}
