import path from 'node:path';
import { promises as fs } from 'node:fs';
import { isInfra } from './failure-class.js';
import { failureOutput, parseFailure } from './ci-repair.js';
import { readReceipts } from './receipt-store.js';
import { readFlowState } from './flow-state.js';

// Failure signatures per project (spec 007, RF-B8-1..RF-B8-3). Every code
// failure of a gate during a check with an issue leaves one line in
// .nano/state/failures.jsonl (local, outside git, bounded). When the current
// failure carries a signature that already sank another issue — it ended
// without accept, or it hit escalate_after there — `next` says "stop and
// escalate" right away instead of burning escalate_after more attempts on a
// known dead end. Infra failures never get a signature: a bigger model does not
// fix the network.

const FILE = path.join('.nano', 'state', 'failures.jsonl');
const KEEP_LINES = 1000;
const MAX_PRIOR = 3;
const SIG_MAX = 160;

// First line that reads as an error, stack frames and TAP status lines left out.
const ERROR_LINE = /\b(?:\w*Error|Exception|assert\w*|expected|error)\b/i;
const NOT_ERROR = /^\s*(?:at\s|not ok\b|ok\b|#|\.\.\.|---)/;

function normalize(text, root) {
  let value = String(text ?? '').split('\\').join('/');
  if (root) value = value.split(String(root).split('\\').join('/')).join('');
  value = value.replace(/:\d+(?::\d+)?\b/g, '').replace(/\(\d+,\d+\)/g, '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  return value.slice(0, SIG_MAX);
}

// Failing test plus error line: the error alone ("expected values to be
// strictly equal") is shared by unrelated failures.
function outputSignature(output, root) {
  const line = output.split(/\r?\n/).find((text) => ERROR_LINE.test(text) && !NOT_ERROR.test(text));
  const parts = [parseFailure(output, root).tests[0], line].filter(Boolean);
  return parts.length ? parts.join(' | ') : null;
}

/**
 * Normalized signature of a failed gate, or null (passed, infra, or nothing
 * specific enough to tell one failure from another).
 */
export function signatureOf(check, root) {
  if (check?.status !== 'failed' || isInfra(check)) return null;
  const output = failureOutput(check);
  if (output !== null) {
    const text = outputSignature(output, root);
    return text ? `${check.name}|${normalize(text, root)}` : null;
  }
  const finding = Array.isArray(check.findings) ? check.findings[0] : null;
  if (!finding?.file) return null;
  return `${check.name}|${normalize(`${finding.file}: ${finding.rule ?? finding.message ?? ''}`, root)}`;
}

// Exported for the evolution cycle (spec 007, RF-C1-1), which clusters these lines.
export async function readLog(root) {
  try {
    return (await fs.readFile(path.join(root, FILE), 'utf8')).split('\n').filter(Boolean).flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  } catch {
    return [];
  }
}

/** One line per signed code failure of the check; best effort, never fails the check. */
export async function recordFailures(root, issue, result, state = {}) {
  if (!issue) return;
  const at = new Date().toISOString();
  const lines = (result.checks ?? []).flatMap((check) => {
    const sig = signatureOf(check, root);
    if (!sig) return [];
    const streak = state.streak?.gate === check.name ? state.streak.count : 1;
    return [{ at, issue, gate: check.name, sig, streak, ...(result.stateId ? { state: result.stateId } : {}) }];
  });
  if (!lines.length) return;
  try {
    const kept = [...(await readLog(root)), ...lines].slice(-KEEP_LINES);
    await fs.mkdir(path.dirname(path.join(root, FILE)), { recursive: true });
    await fs.writeFile(path.join(root, FILE), `${kept.map((line) => JSON.stringify(line)).join('\n')}\n`);
  } catch {
    // Best effort: the log is advice for `next`, never a reason to fail a check.
  }
}

// Issues that ended without accept: receipts and none passed, or an abort event.
async function endedWithoutAccept(root, ids) {
  const receipts = await readReceipts(root).catch(() => []);
  const flow = await readFlowState(root);
  return new Set(ids.filter((id) => {
    const own = receipts.filter((receipt) => receipt.issue === id);
    const aborted = (flow.issues[id]?.events ?? []).some((event) => event.type === 'abort');
    return aborted || (own.length > 0 && !own.some((receipt) => receipt.status === 'passed'));
  }));
}

/**
 * Prior issues the current failure already sank: `{ gate, sig, issues }` for
 * the first failed gate whose signature qualifies, or null.
 */
export async function priorFailures(root, { issue, result, escalateAfter = 3 } = {}) {
  const current = (result?.checks ?? []).map((check) => [check.name, signatureOf(check, root)]).filter(([, sig]) => sig);
  if (!issue || !current.length) return null;
  const sigs = new Set(current.map(([, sig]) => sig));
  const others = (await readLog(root)).filter((line) => line.issue && line.issue !== issue && sigs.has(line.sig));
  if (!others.length) return null;
  const ended = await endedWithoutAccept(root, [...new Set(others.map((line) => line.issue))]);
  for (const [gate, sig] of current) {
    const hits = others.filter((line) => line.sig === sig && (ended.has(line.issue) || line.streak >= escalateAfter));
    const issues = [...new Set(hits.map((line) => line.issue))].sort().slice(0, MAX_PRIOR);
    if (issues.length) return { gate, sig, issues };
  }
  return null;
}
