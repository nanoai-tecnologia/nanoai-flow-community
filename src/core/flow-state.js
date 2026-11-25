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
// `contentTree` (green full checks only): the content identity accept falls back to
// when the stateId moved, so a commit or a criterion mark does not cost a check.
function checkMark(result, content) {
  if (!result.stateId) return {};
  const full = result.projectCommandsRun === true && (!result.affected || result.affected.mode === 'full');
  return { lastCheck: { stateId: result.stateId, status: result.status, full, at: new Date().toISOString(), ...(content ? { contentTree: content } : {}) } };
}

// Only a green full check vouches for content, and only for the tree it ran on:
// stateId is measured before the commands, so a command that rewrote files
// (`eslint --fix`, a snapshot update) leaves a tree no command tested.
async function contentOf(root, result) {
  const full = result.projectCommandsRun === true && (!result.affected || result.affected.mode === 'full');
  if (!result.stateId || result.status !== 'passed' || !full) return null;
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

function checkEvent(failed) {
  const code = failed.filter((check) => !isInfra(check)).map((check) => check.name);
  const infra = failed.filter(isInfra).map((check) => check.name);
  return { at: new Date().toISOString(), type: 'check', ok: !failed.length, ...(code.length ? { failed: code } : {}), ...(infra.length ? { infra } : {}) };
}

// Infra failures (RF-A7-1) leave the streak as it was: they neither count
// toward escalate_after nor break a streak of code failures.
function nextStreak(current, result, failed) {
  if (result.status === 'passed') return null;
  const code = failed.find((check) => !isInfra(check));
  return code ? streak(current.streak, code.name) : current.streak ?? null;
}

// Records one check run: attempts, failure streak of the first failed gate,
// CI rounds when the run is flagged as a CI round, and the check event.
export async function recordCheck(root, issue, result, options = {}) {
  const failed = (result.checks ?? []).filter((check) => check.status === 'failed');
  const content = await contentOf(root, result);
  return updateIssueState(root, issue, (current) => withEvents({
    ...current,
    checks: (current.checks ?? 0) + 1,
    streak: nextStreak(current, result, failed),
    ciRounds: (current.ciRounds ?? 0) + (options.ciRound ? 1 : 0),
    ...checkMark(result, content)
  }, issue ? [checkEvent(failed)] : []));
}

// Each `tool: null` step `next` hands out for an issue is one trip to a human.
// An `optional` step (the rollback offer, spec 007 B5) is an alternative, not a stop.
export async function recordHumanSteps(root, issue, steps = []) {
  const count = steps.filter((step) => step.tool === null && !step.optional).length;
  if (!issue || !count) return;
  const at = new Date().toISOString();
  await updateIssueState(root, issue, (current) => withEvents(current, Array.from({ length: count }, () => ({ at, type: 'human' }))));
}

// The check a receipt runs is a check too, but not an attempt of the issue:
// only the tree state it saw is recorded.
export async function recordCheckState(root, issue, result) {
  const content = await contentOf(root, result);
  return updateIssueState(root, issue, (current) => ({ ...current, ...checkMark(result, content) }));
}

export async function lastCheck(root) {
  const marks = Object.values((await readFlowState(root)).issues).map((entry) => entry?.lastCheck).filter((mark) => mark?.at);
  return marks.sort((a, b) => a.at.localeCompare(b.at)).at(-1) ?? null;
}
