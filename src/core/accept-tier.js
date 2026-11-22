import { readCeremony } from './ceremony.js';
import { declaredTier, tierGap } from './tier.js';
import { taskDiff } from './diff.js';
import { tamperGate } from './tamper.js';

// Tier side of the accept gate (spec 005, RF-15, RF-17, RF-27). A trivial issue
// does not owe the board ritual (card, assignee, workflow, change request), but
// the diff still has to fit the tier and the oracle must be untouched.

const BOARD_GAPS = new Set([
  'started-without-assignee', 'started-not-in-doing', 'stale-column', 'skipped-workflow',
  'closed-without-change-request', 'change-request-off-pattern', 'closed-with-unmerged-change-request'
]);

const gap = (kind, severity, entityId, message, evidence, fix) => ({ kind, severity, entityId, message, evidence, ...(fix ? { fix } : {}) });

export function relaxForTier(gaps, tier) {
  return tier === 'trivial' ? gaps.filter((item) => !BOARD_GAPS.has(item.kind)) : gaps;
}

async function tamperGaps(root, issueId, options) {
  if (options.tamper === false) return [];
  const result = await tamperGate(root, { issue: issueId, base: options.base, memo: options.memo });
  if (result.status !== 'failed') return [];
  return [gap('oracle:tamper', 'blocker', issueId, `Diff afrouxa o oráculo: ${result.findings.map((item) => item.kind).join(', ')}.`, { findings: result.findings }, result.fix)];
}

// Context shared by every issue of one accept run: ceremony, tiers and, for the
// measured issue, its diff (computed once).
export async function tierContext(root, options = {}) {
  const ceremony = await readCeremony(root);
  const diff = options.measureIssue ? await taskDiff(root, options.base, options.memo) : null;
  return { ceremony, diff, tiers: options.tiers ?? {} };
}

export function tierOf(issue, context) {
  return context.tiers[issue.id] ?? declaredTier(issue, context.ceremony);
}

export async function tierGaps(root, issue, context, options = {}) {
  if (issue.id !== options.measureIssue) return [];
  const tier = tierOf(issue, context);
  const underdeclared = tierGap(issue.id, tier, context.diff, context.ceremony);
  return [...(underdeclared ? [underdeclared] : []), ...(await tamperGaps(root, issue.id, options))];
}
