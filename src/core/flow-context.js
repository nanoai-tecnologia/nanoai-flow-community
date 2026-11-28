import { verificationProof } from './verification.js';
import { readQuality, ruleEnabled } from './policy.js';
import { readPermissions } from './config.js';
import { loadTraceInput } from './trace-input.js';
import { readCeremony, tierPolicy, tierBudget } from './ceremony.js';
import { declaredTier } from './tier.js';
import { issueState, recordHumanSteps, recordAgentStep } from './flow-state.js';
import { budgetState } from './budget-state.js';
import { budgetProgress, markBudget, loopDetected, poolState } from './budget-guard.js';
import { collectUsage } from './usage.js';
import { resolveProjectPathSafe } from './path-sandbox.js';

// Context a flow tool hands to `next` (moved out of flow.js): tier, policy,
// proof, budget and, from spec 008 F1-ORC, progress, loop and attempts pool.

export const issueOf = (args = {}) => args.issue ?? args.issueId ?? undefined;
export const tiersFor = (issue, tier) => (issue ? { [issue]: tier } : undefined);

async function proofContext(root) {
  const requireProof = ruleEnabled(await readQuality(root), 'require_verification_proof', false);
  return { requireProof, proof: requireProof ? await verificationProof(root) : null };
}

export async function traceIssue(root, issue, inputPath) {
  if (!issue) return null;
  const input = await loadTraceInput(root, { inputPath, optional: true }).catch(() => null);
  return input?.issues.find((item) => item.id === issue) ?? null;
}

// Raised (or human-lowered) tier recorded at start wins; otherwise the issue's
// declared tier; without an issue, the policy default.
export async function issueTier(root, issue, options = {}) {
  const ceremony = options.ceremony ?? await readCeremony(root);
  const state = options.state ?? await issueState(root, issue);
  if (state.tier) return state.tier;
  return declaredTier(await traceIssue(root, issue, options.inputPath), ceremony);
}

// Read from the issue's fresh state: the flow has just recorded its call. A
// blown budget marks the moment, so the next flow call needs new progress.
async function guardContext(root, issue, policy, tier, usage) {
  const fresh = await issueState(root, issue);
  const budget = budgetState(usage, policy, tier, budgetProgress(fresh));
  if (budget?.exceeded) await markBudget(root, issue);
  return { budget, loop: loopDetected(fresh.calls, policy.loop_repeats), pool: await poolState(root, issue, fresh.failedTrees, policy.attempts_per_issue) };
}

export async function flowContext(root, issue, options = {}) {
  const ceremony = await readCeremony(root);
  const state = options.state ?? await issueState(root, issue);
  const tier = await issueTier(root, issue, { ...options, ceremony, state });
  return {
    issue, tier, ceremony, bestOfN: tierPolicy(ceremony, tier).best_of_n,
    permissions: await readPermissions(root),
    failures: state.streak ? { ...state.streak, escalateAfter: ceremony.escalate_after } : null,
    ciRounds: { count: state.ciRounds ?? 0, cap: ceremony.ci_rounds },
    ...(await guardContext(root, issue, tierBudget(ceremony, tier), tier, options.usage)),
    ...(await proofContext(root))
  };
}

// `next` of a flow tool, plus its bookkeeping: each human step lands in the
// issue's event log (RF-A7-2) and a budget warning rides along for the CLI
// line (RF-A6-2, ui-contract).
export async function planned(root, issue, ctx, steps) {
  await recordHumanSteps(root, issue, steps);
  await recordAgentStep(root, issue, steps);
  return { next: steps, ...(ctx.budget?.warning ? { budgetWarning: ctx.budget.warning } : {}) };
}

// MCP receives a path relative to the project (sandboxed); the CLI may pass the
// host transcript anywhere on disk. The path itself never reaches the receipt.
async function usageFile(root, args) {
  if (args.usageFile) return args.usageFile;
  return args.usageFrom ? resolveProjectPathSafe(root, args.usageFrom) : undefined;
}

// Attempts = every check of the issue plus every best-of-N candidate (RF-12).
export async function usageForFlow(root, args, { issue, tier, state }) {
  const attempts = Math.max(1, (state?.checks ?? 0) + (state?.candidates ?? 0));
  return collectUsage(root, { usageFile: await usageFile(root, args), issue, tier, attempts });
}
