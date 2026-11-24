import path from 'node:path';
import { readText, writeText, exists } from './fs.js';

// Per-issue flow state, local and not versioned (.nano/state/flow.json): how
// many checks ran, the current streak of failures of the same gate (escalation
// hint, RF-23), CI rounds (cap, RF-24) and the effective tier chosen at start.
// It is bookkeeping for `next`, never a gate by itself.

const FILE = path.join('.nano', 'state', 'flow.json');
export const NO_ISSUE = '_';

export async function readFlowState(root) {
  const file = path.join(root, FILE);
  if (!(await exists(file))) return { schemaVersion: 1, issues: {} };
  try {
    const parsed = JSON.parse(await readText(file));
    return { schemaVersion: 1, issues: parsed?.issues ?? {} };
  } catch {
    return { schemaVersion: 1, issues: {} };
  }
}

async function writeFlowState(root, state) {
  await writeText(path.join(root, FILE), `${JSON.stringify(state)}\n`);
}

export async function issueState(root, issue) {
  return (await readFlowState(root)).issues[issue ?? NO_ISSUE] ?? {};
}

export async function updateIssueState(root, issue, update) {
  const state = await readFlowState(root);
  const key = issue ?? NO_ISSUE;
  state.issues[key] = update(state.issues[key] ?? {});
  await writeFlowState(root, state);
  return state.issues[key];
}

function streak(previous, gate) {
  if (!gate) return null;
  return previous?.gate === gate ? { gate, count: previous.count + 1 } : { gate, count: 1 };
}

// The tree state a check saw (spec 007, RF-A4-3): accept compares it with the
// current one. Kept per issue entry; lastCheck reads the newest of them.
function checkMark(result) {
  if (!result.stateId) return {};
  const full = result.projectCommandsRun === true && (!result.affected || result.affected.mode === 'full');
  return { lastCheck: { stateId: result.stateId, status: result.status, full, at: new Date().toISOString() } };
}

// Records one check run: attempts, failure streak of the first failed gate and
// CI rounds when the run is flagged as a CI round.
export function recordCheck(root, issue, result, options = {}) {
  const firstFailed = (result.checks ?? []).find((check) => check.status === 'failed')?.name;
  return updateIssueState(root, issue, (current) => ({
    ...current,
    checks: (current.checks ?? 0) + 1,
    streak: result.status === 'passed' ? null : streak(current.streak, firstFailed),
    ciRounds: (current.ciRounds ?? 0) + (options.ciRound ? 1 : 0),
    ...checkMark(result)
  }));
}

// The check a receipt runs is a check too, but not an attempt of the issue:
// only the tree state it saw is recorded.
export function recordCheckState(root, issue, result) {
  return updateIssueState(root, issue, (current) => ({ ...current, ...checkMark(result) }));
}

export async function lastCheck(root) {
  const marks = Object.values((await readFlowState(root)).issues).map((entry) => entry?.lastCheck).filter((mark) => mark?.at);
  return marks.sort((a, b) => a.at.localeCompare(b.at)).at(-1) ?? null;
}
