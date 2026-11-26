import { readCeremony } from './ceremony.js';
import { declaredTier, tierGap } from './tier.js';
import { taskDiff } from './diff.js';
import { tamperGate } from './tamper.js';
import { SNAPSHOT, snapshotGap } from './integrity.js';
import { stateGap } from './verification.js';
import path from 'node:path';
import { readText } from './fs.js';
import { emittedTargets } from './emitters.js';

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
  const tamper = result.status === 'failed' ? [gap('oracle:tamper', 'blocker', issueId, `Diff afrouxa o oráculo: ${result.findings.map((item) => item.kind).join(', ')}.`, { findings: result.findings }, result.fix)] : [];
  // Spec 007 RF-A5-2: the snapshot taken at start sees what the diff does not.
  const snapshot = await snapshotGap(root, issueId);
  return snapshot ? [...tamper, gap(SNAPSHOT, 'blocker', issueId, snapshot.message, snapshot.evidence, snapshot.fix)] : tamper;
}

// Spec 007 RF-A4-3: an edit after the last check means no check saw this tree.
async function stateGaps(root, issueId, options) {
  if (options.verifyState === false) return [];
  const stale = await stateGap(root, issueId, { input: options.input, inputPath: options.inputPath });
  return stale ? [gap(stale.kind ?? 'verification:state', stale.severity ?? 'blocker', issueId, stale.message, stale.evidence, stale.fix)] : [];
}

// Context shared by every issue of one accept run: ceremony, tiers and, for the
// measured issue, its diff (computed once).
export async function tierContext(root, options = {}) {
  const ceremony = await readCeremony(root);
  const diff = options.measureIssue ? await taskDiff(root, options.base, options.memo) : null;
  return { ceremony, diff, generated: diff ? await generatedFiles(root) : [], tiers: options.tiers ?? {} };
}

// Context files `emit` writes, when they still hold exactly what it would write:
// a copy of .nano/model/rules.md, not task size (tier.js). A hand-edited one counts.
async function generatedFiles(root) {
  const targets = await emittedTargets(root).catch(() => []);
  const same = await Promise.all(targets.map(async (target) => typeof target.content === 'string' && (await readText(path.join(root, target.file), null)) === target.content));
  return targets.filter((_, index) => same[index]).map((target) => target.file);
}

export function tierOf(issue, context) {
  return context.tiers[issue.id] ?? declaredTier(issue, context.ceremony);
}

export async function tierGaps(root, issue, context, options = {}) {
  if (issue.id !== options.measureIssue) return [];
  const tier = tierOf(issue, context);
  const underdeclared = tierGap(issue.id, tier, context.diff, context.ceremony, context.generated);
  return [...(underdeclared ? [underdeclared] : []), ...(await stateGaps(root, issue.id, options)), ...(await tamperGaps(root, issue.id, options))];
}
