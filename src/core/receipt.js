import path from 'node:path';
import { ensureDir, writeText } from './fs.js';
import { runCheck } from './checks.js';
import { headSha } from './git.js';
import { collectUsage, consumeUsageFile } from './usage.js';

// Receipt 1.1 (spec 005, RF-07..RF-12): additive over 1.0 — `issue`, `tier`,
// `usage`, `usageReason`, `usageWarnings`. `projectCommandsRun` and `headSha`
// stay: the verification gate reads them.
export const RECEIPT_SCHEMA_VERSION = '1.1';

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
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

function evidenceFiles(check, receiptId) {
  const evidence = [];
  if (check.capabilities?.trace?.configured) evidence.push('TRACE.json', 'TRACE.md');
  if (check.capabilities?.accept?.configured) evidence.push('ACCEPTANCE.json', 'ACCEPTANCE.md');
  evidence.push(`.nano/receipts/${receiptId}/checks.json`);
  return evidence;
}

function usageFields(info) {
  return { usage: info.usage, ...(info.usageReason ? { usageReason: info.usageReason } : {}), usageWarnings: info.usageWarnings ?? [] };
}

function buildSummary(root, check, options, receiptId, head, usageInfo) {
  return {
    schemaVersion: RECEIPT_SCHEMA_VERSION, receiptId,
    ...(options.issue ? { issue: String(options.issue) } : {}), ...(options.tier ? { tier: options.tier } : {}), project: { name: path.basename(path.resolve(root)) },
    status: check.status, exitCode: check.status === 'passed' ? 0 : 1, createdAt: new Date().toISOString(),
    projectCommandsRun: check.projectCommandsRun === true, headSha: head,
    ...(options.role ? { role: options.role } : {}),
    capabilities: capabilitySummary(check.capabilities),
    checks: check.checks.map((item) => ({ name: item.name, status: item.status, message: item.message })),
    evidence: evidenceFiles(check, receiptId),
    ...usageFields(usageInfo)
  };
}

async function persistReceipt(root, dir, summary, check) {
  await writeText(path.join(dir, 'summary.json'), `${JSON.stringify(portable(summary, root), null, 2)}\n`);
  await writeText(path.join(dir, 'checks.json'), `${JSON.stringify(portable(check, root), null, 2)}\n`);
  await writeText(path.join(dir, 'agent-decisions.md'), '# Agent Decisions\n\nReceipt portátil gerado pelo Nano Flow.\n');
}

export async function generateReceipt(root, options = {}) {
  const check = options.check ?? await runCheck(root, { ...options, writeCapabilityReports: true });
  const receiptId = stamp();
  const dir = path.join(root, '.nano/receipts', receiptId);
  await ensureDir(dir);
  const usageInfo = options.usageInfo ?? await collectUsage(root, { usageFile: options.usageFile, issue: options.issue, tier: options.tier, attempts: options.attempts });
  const summary = buildSummary(root, check, options, receiptId, await headSha(root), usageInfo);
  await persistReceipt(root, dir, summary, check);
  if (summary.usage?.source === 'file') await consumeUsageFile(root);
  return { dir, summary };
}
