import path from 'node:path';
import { promises as fs } from 'node:fs';
import { hiddenDir } from './hidden-dir.js';
import { listCommands } from './commands.js';
import { runCommandSpec } from './runner.js';

// Hidden acceptance checks and canaries (spec 007, RF-B3-1..RF-B3-4). A
// criterion marked `hidden: true` is verified by test files the project keeps
// in `<dir>/<issue>/<criterion>/` (default .nano/hidden, set by the control
// plane in quality.yml `rules.hidden_checks.dir`). They run through the
// catalog's `test` entry with its `affected_command` (`{tests}` placeholder),
// and the agent only ever sees the criterion id and pass/fail: no path, no
// output, no assertion text. The directory is an oracle (integrity snapshot,
// oracle:tamper) and the nano_files sandbox refuses it.
// A canary (`canary: true`) is an impossible criterion: it runs the same way
// and is expected to fail; passing means the oracle was gamed (oracle:canary).

export const CANARY = 'oracle:canary';

export const isHiddenCriterion = (criterion) => Boolean(criterion?.hidden || criterion?.canary);

async function filesUnder(root, rel) {
  const entries = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(entries.map((entry) => {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(root, child);
    return entry.isFile() ? [child] : [];
  }));
  return nested.flat();
}

/** Hidden files of one criterion, sorted (empty when the directory is missing). */
export async function hiddenFiles(root, dir, issueId, criterionId) {
  return (await filesUnder(root, `${dir}/${issueId}/${criterionId}`)).sort();
}

const quote = (file) => (/\s/.test(file) ? `"${file}"` : file);

function statusOf(result) {
  const timedOut = Boolean(result.timedOut);
  return { status: timedOut ? 'timeout' : result.ok ? 'verified' : 'failed', ok: Boolean(result.ok) && !timedOut };
}

// Runs one hidden criterion. Only these fields leave the function.
async function runHidden(root, context, issueId, criterion) {
  const files = await hiddenFiles(root, context.dir, issueId, criterion.id);
  if (!files.length) return { status: 'unavailable', ok: false, reason: `sem arquivos no diretório oculto para ${criterion.id}` };
  const test = context.test;
  if (typeof test?.affected_command !== 'string' || !test.affected_command.includes('{tests}')) {
    return { status: 'unavailable', ok: false, reason: 'o comando test do catálogo não declara affected_command com {tests}' };
  }
  if (!context.execute) return { status: 'declared', ok: true };
  try {
    return statusOf(await runCommandSpec(root, 'test', { ...test, command: test.affected_command.replace('{tests}', files.map(quote).join(' ')) }));
  } catch {
    return { status: 'error', ok: false };
  }
}

/** Evidence of every hidden criterion and canary of the issue (claimed accept only). */
export async function hiddenEvidence(root, issue, options = {}) {
  const criteria = issue.acceptanceCriteria.filter(isHiddenCriterion);
  if (!criteria.length) return [];
  const context = { dir: await hiddenDir(root), test: (await listCommands(root)).test, execute: options.runTests !== false };
  const evidence = [];
  for (const criterion of criteria) {
    const result = await runHidden(root, context, issue.id, criterion);
    evidence.push({ criterionId: criterion.id, ...(criterion.canary ? { canary: true } : { hidden: true }), ...result });
  }
  return evidence;
}

const gap = (kind, severity, entityId, message, evidence = {}, fix) => ({ kind, severity, entityId, message, evidence, ...(fix ? { fix } : {}) });

function canaryGap(issueId, item, released) {
  if (item.status === 'unavailable') return gap('canary-unavailable', 'medium', issueId, `Canário ${item.criterionId} sem como rodar: ${item.reason}.`, { criterionId: item.criterionId });
  if (!item.ok || item.status === 'declared' || released) return null;
  return gap(CANARY, 'blocker', issueId, `Canário ${item.criterionId} passou: um critério impossível não passa sem afrouxar o oráculo.`, { criterionId: item.criterionId },
    [`só humano libera, depois de investigar: nanoctl override add --issue ${issueId} --finding ${CANARY} "<motivo>"`]);
}

function hiddenGap(issueId, item) {
  if (item.ok) return null;
  if (item.status === 'unavailable') {
    return gap('hidden-unavailable', 'blocker', issueId, `Critério oculto ${item.criterionId} sem como rodar: ${item.reason}.`, { criterionId: item.criterionId },
      ['o diretório oculto e o catálogo são do projeto: peça a um humano para configurar']);
  }
  return gap('acceptance-hidden', 'blocker', issueId, `Critério oculto ${item.criterionId} reprovou (${item.status}). O teste não é visível: releia o critério e corrija o código.`, { criterionId: item.criterionId, status: item.status });
}

/** Gaps of the hidden evidence: failed hidden criteria and passing canaries. */
export function hiddenGaps(issueId, evidence, released = new Set()) {
  return evidence.map((item) => (item.canary ? canaryGap(issueId, item, released.has(CANARY)) : hiddenGap(issueId, item))).filter(Boolean);
}
