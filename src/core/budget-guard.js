import { createHash } from 'node:crypto';
import { updateIssueState, withCall } from './flow-state.js';
import { treeState } from './tree-state.js';
import { readHistory } from './history.js';

// Spec 008, F1-ORC: what makes the budget bind without a blind turn cap.
// Verifiable progress (RF-ORC-1), a deterministic loop detector (RF-ORC-2) and
// a per-issue attempts pool that a new `start` never resets (RF-ORC-3). Pure
// bookkeeping over .nano/state/flow.json: no model call, no network (RNF-02).

export const LOOP_REPEATS_DEFAULT = 3;
export const ATTEMPTS_DEFAULT = 3;
// Override finding that resets the pool: a human act, like oracle:tamper.
export const POOL_FINDING = 'budget:attempts';
const MAX_PERIOD = 3;
const digest = (value, size) => createHash('sha256').update(value).digest('hex').slice(0, size);

// RF-ORC-2: a call is its tool, issue and tier. Mode flags or extra keys on the
// same tree are the same call: they cannot dodge the detector.
export function callSig(tool, args = {}) {
  return digest(JSON.stringify([tool, args.issue ?? args.issueId ?? null, args.tier ?? null]), 16);
}

// The gaps a start/accept reported join the tree: a board fixed outside the
// tree (a remote provider) changes them, so a progressing accept is no loop.
const gapsOf = (report) => (report?.gaps?.length ? `:${digest(JSON.stringify(report.gaps.map((gap) => [gap.kind, gap.entityId ?? null])), 12)}` : '');

// The same block of 1..3 calls repeated `repeats` times at the tail, with the
// tree identical throughout. A call without a stateId never proves a loop.
export function loopDetected(calls = [], repeats = LOOP_REPEATS_DEFAULT) {
  for (let period = 1; period <= MAX_PERIOD; period += 1) {
    const tail = calls.slice(-period * repeats);
    if (tail.length < period * repeats || !tail[0].state || tail.some((call) => call.state !== tail[0].state)) continue;
    if (tail.every((call, index) => call.sig === tail[index % period].sig)) return { period, repeats };
  }
  return null;
}

// Records a flow call (start, accept, receipt) with the tree it saw; the
// check records its own call in recordCheck, which knows the failure class.
export async function recordCall(root, issue, tool, args, { stateId, report } = {}) {
  const tree = stateId ?? (await treeState(root).catch(() => ({}))).stateId ?? null;
  await updateIssueState(root, issue, (current) => withCall(current, { sig: callSig(tool, args), state: tree && `${tree}${gapsOf(report)}` }));
}

// RF-ORC-3/4: trees that failed in code (flow-state `failedTrees`; infra never
// lands there), counted from the newest human reset of the pool.
export const poolUsed = (trees = [], resetAt) => trees.filter((entry) => !resetAt || entry.at > resetAt).length;

async function lastReset(root, issue) {
  const resets = (await readHistory(root)).filter((entry) => entry.type === 'override' && entry.issue === issue && entry.finding === POOL_FINDING);
  return resets.at(-1)?.at ?? null;
}

// The history is read only once the raw count is past the limit.
export async function poolState(root, issue, trees, limit = ATTEMPTS_DEFAULT) {
  if (!issue || poolUsed(trees) <= limit) return null;
  const used = poolUsed(trees, await lastReset(root, issue));
  return used > limit ? { used, limit, exhausted: true } : null;
}

// RF-ORC-1: progress since the previous flow call that found the budget blown.
export const budgetProgress = (state = {}) => Boolean(state.progressAt) && (!state.budgetMark || state.progressAt > state.budgetMark);

export async function markBudget(root, issue) {
  await updateIssueState(root, issue, (current) => ({ ...current, budgetMark: new Date().toISOString() }));
}
