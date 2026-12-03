import { runCheck, receiptCheck } from './checks.js';
import { iterativeAffected } from './affected-run.js';
import { start } from './start.js';
import { accept, acceptPreview } from './accept.js';
import { generateReceipt } from './receipt.js';
import { doctorScore } from './doctor.js';
import { overview } from './overview.js';
import { oracleStrength } from './oracle.js';
import { rankCandidates } from './rank.js';
import { integrateSubtasks } from './dag-integrate.js';
import { readPermissions } from './config.js';
import { readCeremony } from './ceremony.js';
import { declaredTier, validTier, effectiveTier } from './tier.js';
import { releasedFindings } from './tamper.js';
import { issueState, recordCheck, recordCheckState, updateIssueState, withEvents } from './flow-state.js';
import { issueOf, tiersFor, traceIssue, issueTier, flowContext, planned, usageForFlow } from './flow-context.js';
import { callSig, recordCall } from './budget-guard.js';
import { autonomyOf } from './autonomy.js';
import { recordFailures } from './failure-log.js';
import { failureContext } from './failure-context.js';
import { withRemoteCi } from './ci-remote.js';
import { recordSnapshot } from './integrity.js';
import { issueFiles } from './oracle-scope.js';
import { recordCheckpoint, rollbackStep, withRollback } from './checkpoint.js';
import { withFixes, fixFor } from './fixes.js';
import { nextForStart, nextForCheck, nextForAccept, nextForReceipt, finish } from './next.js';
import { nextForDoctor } from './next-doctor.js';
import { detailOf, conciseCheck, conciseDoctor, conciseOverview, conciseStart } from './concise.js';
import { receiptStats } from './receipt-stats.js';
import { migrateReceipts, readReceipts } from './receipt-store.js';
import { scmStatus } from './scm-status.js';
import { mergeEvidence, changeRequestForIssue } from './merge-evidence.js';
import { receiptOtel } from './receipt-otel.js';
import { verifyReceipts } from './receipt-verify.js';
import { freshCacheFor } from './receipt-sign.js';
import { recordQuestions, abortIssue, nextForAbort } from './issue-events.js';

// Flow layer (spec 005): wraps the core flow capabilities with `next`, `fix`,
// `detail` and the tier of the issue, shared by the MCP tools and the CLI
// (parity). The core reports stay untouched, so the files they write
// (START.json, receipts) keep their shape. Context and usage live in flow-context.js.

export { flowContext, issueTier, usageForFlow } from './flow-context.js';

// Spec 008 (cost wave): the agent's iterative check runs the affected subset by default.
async function iterativeCheck(root, args, issue, tier) {
  const affected = await iterativeAffected(root, args, issue);
  return withRemoteCi(root, await runCheck(root, { ...args, affected, issue, tiers: tiersFor(issue, tier) }), args);
}

export async function checkFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const issue = issueOf(args);
  const before = await issueState(root, issue);
  const tier = await issueTier(root, issue, { inputPath: args.inputPath, state: before });
  const raw = await iterativeCheck(root, args, issue, tier);
  const result = { ...raw, checks: withFixes(raw.checks) };
  const state = await recordCheck(root, issue, result, { ciRound: Boolean(args.ciRound) && result.remoteCi?.state !== 'pending', sig: callSig('check', args) }); // waiting on CI is not a round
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
  await recordCall(root, issue, 'start', args, { report }); // spec 008, RF-ORC-2: repeated identical starts are a loop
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
  await recordCall(root, issue, 'accept', args, { report });
  const ctx = await flowContext(root, issue, { inputPath: args.inputPath });
  return { ...report, ...(await planned(root, issue, ctx, nextForAccept(report, ctx))) };
}

// Read-only receipt verbs (stats, migrate, verify, otel); null for a receipt write.
function receiptQuery(root, args) {
  if (args.stats) return receiptStats(root, args);
  if (args.migrate) return migrateReceipts(root);
  if (args.otel) return receiptOtel(root); // spec 008 09-3: export OpenTelemetry GenAI spans
  if (args.evidence) return mergeEvidenceQuery(root, args); // spec 008 05-3: who approved + at which stateId
  return args.verify ? verifyReceipts(root) : null;
}

// Spec 008 05-3: bind a receipt (stateId/headSha) to the SCM approval of the
// change-request that closes its issue. The SCM read is best-effort; offline or
// without a provider the evidence still carries the receipt's verifiable state.
async function mergeEvidenceQuery(root, args) {
  const issue = issueOf(args);
  const receipts = await readReceipts(root);
  const receipt = issue ? [...receipts].reverse().find((item) => String(item.issue) === String(issue)) : receipts.at(-1);
  if (!receipt) return { status: 'skipped', reason: 'nenhum receipt para a issue', issue: issue ?? null };
  const status = await scmStatus(root).catch(() => null);
  return mergeEvidence(receipt, changeRequestForIssue(status, receipt.issue));
}

// RF-A7-2: autonomy and RF-B5-3: checkpoint come from the issue's event log;
// spec 008 F6 reads the same entry for the typed escalations/honest exits.
async function issueReceipt(root, issue, receiptArgs, check) {
  const current = issue ? await issueState(root, issue) : null;
  const autonomy = current ? autonomyOf(current) : undefined;
  const escalateAfter = current ? (await readCeremony(root)).escalate_after : undefined;
  return generateReceipt(root, { ...receiptArgs, check, autonomy, entry: current, escalateAfter, checkpoint: current?.checkpoint, agentSteps: current?.agentSteps });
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
  await recordCall(root, issue, 'receipt', args, { stateId: check.stateId });
  await recordCheckpoint(root, issue, check);
  const { check: stored, ...result } = await issueReceipt(root, issue, receiptArgs, check);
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
