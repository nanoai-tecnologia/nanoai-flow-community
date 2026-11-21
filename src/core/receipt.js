import path from 'node:path';
import { ensureDir, writeText } from './fs.js';
import { runCheck } from './checks.js';
import { headSha } from './git.js';
import { normalizeDecisions, renderDecisions } from './decisions.js';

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

function buildSummary(root, check, options, receiptId, head) {
  return {
    schemaVersion: '1.0', receiptId, project: { name: path.basename(path.resolve(root)) },
    status: check.status, exitCode: check.status === 'passed' ? 0 : 1, createdAt: new Date().toISOString(),
    projectCommandsRun: check.projectCommandsRun === true, headSha: head,
    ...(check.affected ? { affected: check.affected } : {}),
    ...(options.decisions?.length ? { decisions: options.decisions } : {}),
    ...(options.role ? { role: options.role } : {}),
    capabilities: capabilitySummary(check.capabilities),
    checks: check.checks.map((item) => ({ name: item.name, status: item.status, message: item.message })),
    evidence: evidenceFiles(check, receiptId)
  };
}

async function persistReceipt(root, dir, summary, check) {
  await writeText(path.join(dir, 'summary.json'), `${JSON.stringify(portable(summary, root), null, 2)}\n`);
  await writeText(path.join(dir, 'checks.json'), `${JSON.stringify(portable(check, root), null, 2)}\n`);
  await writeText(path.join(dir, 'agent-decisions.md'), renderDecisions(summary.decisions ?? []));
}

export async function generateReceipt(root, options = {}) {
  const check = options.check ?? await runCheck(root, { ...options, writeCapabilityReports: true });
  const receiptId = stamp();
  const dir = path.join(root, '.nano/receipts', receiptId);
  await ensureDir(dir);
  // Spec 006 RF-21: decisions the agent declares feed the repository memory.
  const summary = buildSummary(root, check, { ...options, decisions: normalizeDecisions(options.decisions) }, receiptId, await headSha(root));
  await persistReceipt(root, dir, summary, check);
  return { dir, summary };
}
