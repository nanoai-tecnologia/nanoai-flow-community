import path from 'node:path';
import { readText, writeText, exists } from './fs.js';
import { isInfra } from './failure-class.js';
import { contentTree } from './content-tree.js';
import { treeState } from './tree-state.js';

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
// `contentTree` (see contentOf): the content identity accept falls back to
// when the stateId moved, so a commit or a criterion mark does not cost a check.
function checkMark(result, content) {
  if (!result.stateId) return {};
  const full = result.projectCommandsRun === true && (!result.affected || result.affected.mode === 'full');
  return { lastCheck: { stateId: result.stateId, status: result.status, full, at: new Date().toISOString(), ...(content ? { contentTree: content } : {}) } };
}

// Only a full check whose code checks all passed vouches for content, and only
// for the tree it ran on: stateId is measured before the commands, so a command
// that rewrote files (`eslint --fix`, a snapshot update) leaves a tree no command
// tested. A `capability:accept` red only by board or tier gaps still vouches:
// accept judges those gaps again itself, and fixing them is a mark or start, not
// code (eval, spec 007: a missing assignee cost a whole check).
// A later check of the same tree that did not run the commands (fast, affected)
// keeps the content the full check vouched for: it is the same tree (eval: a
// fast check right after the full one sent accept back to a full check).
// Only board and tier gaps: a criterion whose test failed (acceptance-unverified)
// or anything else in the accept report keeps the check from vouching. Same
// kinds as accept-tier.js BOARD_GAPS plus the tier (not imported: the Stop hook
// loads this module).
const BOARD_ONLY = new Set([
  'started-without-assignee', 'started-not-in-doing', 'stale-column', 'skipped-workflow',
  'closed-without-change-request', 'change-request-off-pattern', 'closed-with-unmerged-change-request',
  'tier-underdeclared'
]);
const failing = (gap) => ['blocker', 'high'].includes(gap.severity);

export function codeGreen(result) {
  if (result.status === 'passed') return true;
  const failed = (result.checks ?? []).filter((check) => check.status === 'failed');
  return failed.length > 0 && failed.every((check) => check.name === 'capability:accept'
    && (check.gaps ?? []).filter(failing).length > 0 && check.gaps.filter(failing).every((gap) => BOARD_ONLY.has(gap.kind)));
}

async function contentOf(root, result, previous) {
  if (!result.stateId || !codeGreen(result)) return null;
  const full = result.projectCommandsRun === true && (!result.affected || result.affected.mode === 'full');
  if (!full) return previous?.stateId === result.stateId ? previous.contentTree ?? null : null;
  if ((await treeState(root)).stateId !== result.stateId) return null;
  return contentTree(root);
}

// Event log of an issue (spec 007, RF-A7-2): start, check and human-step
// events, the source of the receipt `autonomy`. Bounded: past MAX_EVENTS the
// oldest go and `eventsDropped` counts them, so autonomy can say it is partial.
export const MAX_EVENTS = 500;

export function withEvents(current, events) {
  if (!events.length) return current;
  const all = [...(current.events ?? []), ...events];
  const dropped = Math.max(0, all.length - MAX_EVENTS);
  return { ...current, events: all.slice(dropped), ...(dropped ? { eventsDropped: (current.eventsDropped ?? 0) + dropped } : {}) };
}

// A code failure names the tree it failed on: the attempts pool counts trees (spec 008, RF-ORC-3).
function checkEvent(failed, stateId) {
  const code = failed.filter((check) => !isInfra(check)).map((check) => check.name);
  const infra = failed.filter(isInfra).map((check) => check.name);
  return { at: new Date().toISOString(), type: 'check', ok: !failed.length, ...(code.length ? { failed: code, ...(stateId ? { state: stateId } : {}) } : {}), ...(infra.length ? { infra } : {}) };
}

// Spec 008, RF-ORC-2: the last flow calls with the tree each saw (loop
// detector); room for loop_repeats up to 10 at period 3.
const MAX_CALLS = 30;
export const withCall = (current, call) => ({ ...current, calls: [...(current.calls ?? []), call].slice(-MAX_CALLS) });

// Spec 008: bounded lists kept apart from the event log, which trims its oldest.
const MAX_TREES = 100;
const now = () => new Date().toISOString();

// RF-ORC-1: progress is a green check on a tree and content never green before
// for the issue. Going back to a vouched tree, or breaking and fixing the same
// file, is no progress; a criterion mark changes the content, so it counts.
function progressFields(current, result, content) {
  const keys = codeGreen(result) ? [result.stateId && `s:${result.stateId}`, content && `c:${content}`].filter(Boolean) : [];
  const greens = current.greens ?? [];
  if (!keys.length || keys.some((key) => greens.includes(key))) return {};
  return { greens: [...greens, ...keys].slice(-MAX_TREES), progressAt: now() };
}

// RF-ORC-3/4: each tree that failed in code, once, with when (the pool).
function failedTree(current, failed, result) {
  if (!failed.some((check) => !isInfra(check))) return {};
  const trees = current.failedTrees ?? [];
  const key = result.stateId ?? now();
  return trees.some((entry) => entry.state === key) ? {} : { failedTrees: [...trees, { state: key, at: now() }].slice(-MAX_TREES) };
}

// Infra failures (RF-A7-1) leave the streak as it was: they neither count
// toward escalate_after nor break a streak of code failures.
function nextStreak(current, result, failed) {
  if (result.status === 'passed') return null;
  const code = failed.find((check) => !isInfra(check));
  return code ? streak(current.streak, code.name) : current.streak ?? null;
}

// Records one check run: attempts, failure streak of the first failed gate,
// CI rounds when the run is flagged as a CI round, the check event, progress
// and the call (`options.sig`); an infra-only failure is no call (RF-ORC-4).
export async function recordCheck(root, issue, result, options = {}) {
  const failed = (result.checks ?? []).filter((check) => check.status === 'failed');
  const content = await contentOf(root, result, await lastCheck(root));
  const infraOnly = failed.length > 0 && failed.every(isInfra);
  return updateIssueState(root, issue, (current) => withEvents({
    ...(options.sig && !infraOnly ? withCall(current, { sig: options.sig, state: result.stateId ?? null }) : current),
    checks: (current.checks ?? 0) + 1,
    streak: nextStreak(current, result, failed),
    ciRounds: (current.ciRounds ?? 0) + (options.ciRound ? 1 : 0),
    ...progressFields(current, result, content),
    ...failedTree(current, failed, result),
    ...checkMark(result, content)
  }, issue ? [checkEvent(failed, result.stateId)] : []));
}

// Each `tool: null` step `next` hands out for an issue is one trip to a human.
// An `optional` step (the rollback offer, spec 007 B5) is an alternative, not a stop.
export async function recordHumanSteps(root, issue, steps = []) {
  const count = steps.filter((step) => step.tool === null && !step.optional).length;
  if (!issue || !count) return;
  const at = new Date().toISOString();
  await updateIssueState(root, issue, (current) => withEvents(current, Array.from({ length: count }, () => ({ at, type: 'human' }))));
}

// Spec 008, RF-RCP-1: a list led by an agent step is one agent turn (`turns` without usage).
export async function recordAgentStep(root, issue, steps = []) {
  if (!issue || !steps[0]?.tool) return;
  await updateIssueState(root, issue, (current) => ({ ...current, agentSteps: (current.agentSteps ?? 0) + 1 }));
}

// The check a receipt runs is a check too, but not an attempt of the issue:
// only the tree state it saw is recorded, and the progress it shows.
export async function recordCheckState(root, issue, result) {
  const content = await contentOf(root, result, await lastCheck(root));
  return updateIssueState(root, issue, (current) => ({ ...current, ...progressFields(current, result, content), ...checkMark(result, content) }));
}

export async function lastCheck(root) {
  const marks = Object.values((await readFlowState(root)).issues).map((entry) => entry?.lastCheck).filter((mark) => mark?.at);
  return marks.sort((a, b) => a.at.localeCompare(b.at)).at(-1) ?? null;
}
