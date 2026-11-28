import { runCheck, receiptCheck } from './checks.js';
import { start } from './start.js';
import { accept, acceptPreview } from './accept.js';
import { generateReceipt } from './receipt.js';
import { doctorScore } from './doctor.js';
import { overview } from './overview.js';
import { oracleStrength } from './oracle.js';
import { rankCandidates } from './rank.js';
import { integrateSubtasks } from './dag-integrate.js';
import { verificationProof } from './verification.js';
import { readQuality, ruleEnabled } from './policy.js';
import { readPermissions } from './config.js';
import { loadTraceInput } from './trace-input.js';
import { readCeremony, tierPolicy, tierBudget } from './ceremony.js';
import { declaredTier, validTier, effectiveTier } from './tier.js';
import { releasedFindings } from './tamper.js';
import { issueState, recordCheck, recordCheckState, updateIssueState, recordHumanSteps, withEvents } from './flow-state.js';
import { autonomyOf } from './autonomy.js';
import { recordFailures } from './failure-log.js';
import { failureContext } from './failure-context.js';
import { withRemoteCi } from './ci-remote.js';
import { recordSnapshot } from './integrity.js';
import { issueFiles } from './oracle-scope.js';
import { recordCheckpoint, rollbackStep, withRollback } from './checkpoint.js';
import { withFixes, fixFor } from './fixes.js';
import { nextForStart, nextForCheck, nextForAccept, nextForReceipt, budgetState, finish } from './next.js';
import { nextForDoctor } from './next-doctor.js';
import { detailOf, conciseCheck, conciseDoctor, conciseOverview, conciseStart } from './concise.js';
import { collectUsage } from './usage.js';
import { receiptStats } from './receipt-stats.js';
import { migrateReceipts } from './receipt-store.js';
import { verifyReceipts } from './receipt-verify.js';
import { freshCacheFor } from './receipt-sign.js';
import { resolveProjectPathSafe } from './path-sandbox.js';
import { recordQuestions, abortIssue, nextForAbort } from './issue-events.js';

// Flow layer (spec 005): wraps the core flow capabilities with `next`, `fix`,
// `detail` and the tier of the issue, shared by the MCP tools and the CLI
// (parity). The core reports stay untouched, so the files they write
// (START.json, receipts) keep their shape.

const issueOf = (args = {}) => args.issue ?? args.issueId ?? undefined;

async function proofContext(root) {
  const requireProof = ruleEnabled(await readQuality(root), 'require_verification_proof', false);
  return { requireProof, proof: requireProof ? await verificationProof(root) : null };
}

async function traceIssue(root, issue, inputPath) {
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

export async function flowContext(root, issue, options = {}) {
  const ceremony = await readCeremony(root);
  const state = options.state ?? await issueState(root, issue);
  const tier = await issueTier(root, issue, { ...options, ceremony, state });
  const policy = tierPolicy(ceremony, tier);
  return {
    issue, tier, ceremony, bestOfN: policy.best_of_n,
    permissions: await readPermissions(root),
    failures: state.streak ? { ...state.streak, escalateAfter: ceremony.escalate_after } : null,
    ciRounds: { count: state.ciRounds ?? 0, cap: ceremony.ci_rounds },
    budget: budgetState(options.usage, tierBudget(ceremony, tier), tier),
    ...(await proofContext(root))
  };
}

// `next` of a flow tool, plus its bookkeeping: each human step lands in the
// issue's event log (RF-A7-2) and a budget warning rides along for the CLI
// line (RF-A6-2, ui-contract).
async function planned(root, issue, ctx, steps) {
  await recordHumanSteps(root, issue, steps);
  return { next: steps, ...(ctx.budget?.warning ? { budgetWarning: ctx.budget.warning } : {}) };
}

const tiersFor = (issue, tier) => (issue ? { [issue]: tier } : undefined);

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

export async function checkFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const issue = issueOf(args);
  const before = await issueState(root, issue);
  const tier = await issueTier(root, issue, { inputPath: args.inputPath, state: before });
  const raw = await withRemoteCi(root, await runCheck(root, { ...args, issue, tiers: tiersFor(issue, tier) }), args);
  const result = { ...raw, checks: withFixes(raw.checks) };
  const state = await recordCheck(root, issue, result, { ciRound: Boolean(args.ciRound) && result.remoteCi?.state !== 'pending' }); // waiting on CI is not a round
  // Spec 007, B5: a green check is the new checkpoint; a worse one offers the way back.
  await recordCheckpoint(root, issue, result);
  await recordFailures(root, issue, result, state);
  const usageInfo = await usageForFlow(root, args, { issue, tier, state });
  const base = await flowContext(root, issue, { state, usage: usageInfo.usage, inputPath: args.inputPath });
  // Spec 007, B7/B8: repair verdict and failure history of a red check.
  const failure = await failureContext(root, { issue, result, previous: before.lastCheck, base: args.base, escalateAfter: base.ceremony.escalate_after });
  const acceptPrep = issue && tier !== 'trivial' && result.status === 'passed' ? await acceptPreview(root, issue, args.inputPath) : [];
  const ctx = { ...base, ...failure, ciRound: Boolean(args.ciRound), acceptPrep };
  const tail = await planned(root, issue, ctx, withRollback(nextForCheck(result, ctx), rollbackStep(issue, state.checkpoint, result)));
  return detail === 'full' ? { ...result, usageReason: usageInfo.usageReason, ...tail } : { ...conciseCheck(result), ...tail };
}

async function startTier(root, args, issue) {
  const ceremony = await readCeremony(root);
  const declared = declaredTier(await traceIssue(root, issue, args.inputPath), ceremony);
  const chosen = effectiveTier(declared, validTier(args.tier), await releasedFindings(root, issue));
  // The start event opens the unattended window of the issue (RF-A7-2).
  const events = issue ? [{ at: new Date().toISOString(), type: 'start' }] : [];
  await updateIssueState(root, issue, (state) => withEvents({ ...state, tier: chosen.source === 'declared' ? undefined : chosen.tier }, events));
  return chosen;
}

export async function startFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const issue = issueOf(args);
  const chosen = await startTier(root, args, issue);
  const report = await start(root, { issueId: issue, inputPath: args.inputPath, write: args.write !== false, tier: chosen.tier });
  // RF-A5-1/A5-4: oracles fingerprinted once ready (whatever `write` says); `files` now = test scope.
  const integrity = report.ready ? await recordSnapshot(root, report.issue.id, await issueFiles(root, report.issue.id, args.inputPath)) : undefined;
  await recordQuestions(root, issue, report.questions);
  const ctx = await flowContext(root, issue, { inputPath: args.inputPath });
  const tail = await planned(root, issue, ctx, nextForStart(report, ctx));
  const body = { ...report, tier: chosen.tier, ...(chosen.refused ? { tierRefused: chosen.refused } : {}), ...(integrity ? { integrity } : {}) };
  return detail === 'full' ? { ...body, ...tail } : { ...conciseStart(body), ...tail };
}

// Spec 007 RF-B3-5: the abort verb rides on nano_accept (`action: "abort"`).
async function abortFlow(root, args) {
  const report = await abortIssue(root, { ...args, issue: issueOf(args) });
  const ctx = await flowContext(root, report.issue, { inputPath: args.inputPath });
  return { ...report, ...(await planned(root, report.issue, ctx, finish(nextForAbort(report), ctx))) };
}

export async function acceptFlow(root, args = {}) {
  if (args.abort) return abortFlow(root, args);
  const issue = issueOf(args);
  const tier = await issueTier(root, issue, { inputPath: args.inputPath });
  const options = { inputPath: args.inputPath, write: args.write !== false, runTests: args.runTests !== false, issue, measureIssue: issue, base: args.base, tiers: tiersFor(issue, tier) };
  const report = await accept(root, options);
  const ctx = await flowContext(root, issue, { inputPath: args.inputPath });
  return { ...report, ...(await planned(root, issue, ctx, nextForAccept(report, ctx))) };
}

// Read-only receipt verbs (stats, migrate, verify); null for a receipt write.
function receiptQuery(root, args) {
  if (args.stats) return receiptStats(root, args);
  if (args.migrate) return migrateReceipts(root);
  return args.verify ? verifyReceipts(root) : null;
}

export async function receiptFlow(root, args = {}) {
  const query = receiptQuery(root, args);
  if (query) return query;
  const issue = issueOf(args);
  const state = await issueState(root, issue);
  const tier = issue ? await issueTier(root, issue, { state, inputPath: args.inputPath }) : undefined;
  const usageInfo = await usageForFlow(root, args, { issue, tier, state });
  const receiptArgs = { ...args, issue, tier, tiers: tiersFor(issue, tier), usageInfo, freshCache: await freshCacheFor(root) }; // RF-C3-8
  const check = args.check ?? await receiptCheck(root, receiptArgs);
  await recordCheckState(root, issue, check);
  await recordCheckpoint(root, issue, check);
  // RF-A7-2: autonomy only with an issue, from its event log; RF-B5-3: its checkpoint.
  const current = issue ? await issueState(root, issue) : null;
  const autonomy = current ? autonomyOf(current) : undefined;
  const { check: stored, ...result } = await generateReceipt(root, { ...receiptArgs, check, autonomy, checkpoint: current?.checkpoint });
  const checks = (result.summary.checks ?? []).map((check) => (check.status === 'failed' ? { ...check, fix: fixFor(check) } : check));
  const ctx = await flowContext(root, issue, { state, usage: usageInfo.usage, inputPath: args.inputPath });
  return { ...result, ...(await planned(root, issue, ctx, nextForReceipt({ ...result.summary, checks }, ctx))) };
}

export async function doctorFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const doctor = await doctorScore(root, { checkUpdate: Boolean(args.checkUpdate) });
  const oracle = await oracleStrength(root);
  const next = nextForDoctor(doctor, oracle, { permissions: await readPermissions(root) });
  return shapeDoctor(doctor, oracle, next, detail);
}

export function shapeDoctor(doctor, oracle, next, detail) {
  return detail === 'full' ? { ...doctor, next } : { ...conciseDoctor(doctor), oracle: { score: oracle.score, missing: oracle.missing }, next };
}

export async function overviewFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const data = await overview(root, args);
  return detail === 'full' ? data : conciseOverview(data);
}

// Best-of-N candidates are attempts too (RF-12): they count in the accepted task's cost.
export async function rankFlow(root, args = {}) {
  const result = await rankCandidates(root, args, runCheck);
  if (args.issue) await updateIssueState(root, args.issue, (state) => ({ ...state, candidates: (state.candidates ?? 0) + result.ranked.length }));
  return result;
}

// Spec 007, C2: verified integration of a decomposed issue; check = runCheck.
export function integrateFlow(root, args = {}) {
  return integrateSubtasks(root, { issue: issueOf(args), skipProjectCommands: Boolean(args.skipProjectCommands) }, runCheck);
}
