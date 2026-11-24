import { runCheck, receiptCheck } from './checks.js';
import { start } from './start.js';
import { accept } from './accept.js';
import { generateReceipt } from './receipt.js';
import { doctorScore } from './doctor.js';
import { overview } from './overview.js';
import { oracleStrength } from './oracle.js';
import { rankCandidates } from './rank.js';
import { verificationProof } from './verification.js';
import { readQuality, ruleEnabled } from './policy.js';
import { readPermissions } from './config.js';
import { loadTraceInput } from './trace-input.js';
import { readCeremony, tierPolicy } from './ceremony.js';
import { declaredTier, validTier, effectiveTier } from './tier.js';
import { releasedFindings } from './tamper.js';
import { issueState, recordCheck, recordCheckState, updateIssueState } from './flow-state.js';
import { recordSnapshot } from './integrity.js';
import { withFixes, fixFor } from './fixes.js';
import { nextForStart, nextForCheck, nextForAccept, nextForReceipt, budgetState } from './next.js';
import { nextForDoctor } from './next-doctor.js';
import { detailOf, conciseCheck, conciseDoctor, conciseOverview, conciseStart } from './concise.js';
import { collectUsage } from './usage.js';
import { receiptStats } from './receipt-stats.js';
import { migrateReceipts } from './receipt-store.js';
import { resolveProjectPathSafe } from './path-sandbox.js';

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
    budget: budgetState(options.usage, policy.budget),
    ...(await proofContext(root))
  };
}

const tiersFor = (issue, tier) => (issue ? { [issue]: tier } : undefined);

// MCP receives a path relative to the project (sandboxed); the CLI may pass
// the host transcript anywhere on disk. The path itself never reaches the
// receipt.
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
  const tier = await issueTier(root, issue, { inputPath: args.inputPath });
  const raw = await runCheck(root, { ...args, issue, tiers: tiersFor(issue, tier) });
  const result = { ...raw, checks: withFixes(raw.checks) };
  const state = await recordCheck(root, issue, result, { ciRound: Boolean(args.ciRound) });
  const usageInfo = await usageForFlow(root, args, { issue, tier, state });
  const next = nextForCheck(result, await flowContext(root, issue, { state, usage: usageInfo.usage, inputPath: args.inputPath }));
  return detail === 'full' ? { ...result, usageReason: usageInfo.usageReason, next } : { ...conciseCheck(result), next };
}

async function startTier(root, args, issue) {
  const ceremony = await readCeremony(root);
  const declared = declaredTier(await traceIssue(root, issue, args.inputPath), ceremony);
  const chosen = effectiveTier(declared, validTier(args.tier), await releasedFindings(root, issue));
  await updateIssueState(root, issue, (state) => ({ ...state, tier: chosen.source === 'declared' ? undefined : chosen.tier }));
  return chosen;
}

export async function startFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const issue = issueOf(args);
  const chosen = await startTier(root, args, issue);
  const report = await start(root, { issueId: issue, inputPath: args.inputPath, write: args.write !== false, tier: chosen.tier });
  // Spec 007 RF-A5-1: oracles are fingerprinted once the issue is ready, whatever `write` says.
  const integrity = report.ready ? await recordSnapshot(root, report.issue.id) : undefined;
  const next = nextForStart(report, await flowContext(root, issue, { inputPath: args.inputPath }));
  const body = { ...report, tier: chosen.tier, ...(chosen.refused ? { tierRefused: chosen.refused } : {}), ...(integrity ? { integrity } : {}) };
  return detail === 'full' ? { ...body, next } : { ...conciseStart(body), next };
}

export async function acceptFlow(root, args = {}) {
  const issue = issueOf(args);
  const tier = await issueTier(root, issue, { inputPath: args.inputPath });
  const options = { inputPath: args.inputPath, write: args.write !== false, runTests: args.runTests !== false, issue, measureIssue: issue, base: args.base, tiers: tiersFor(issue, tier) };
  const report = await accept(root, options);
  return { ...report, next: nextForAccept(report, await flowContext(root, issue, { inputPath: args.inputPath })) };
}

export async function receiptFlow(root, args = {}) {
  if (args.stats) return receiptStats(root, args);
  if (args.migrate) return migrateReceipts(root);
  const issue = issueOf(args);
  const state = await issueState(root, issue);
  const tier = issue ? await issueTier(root, issue, { state, inputPath: args.inputPath }) : undefined;
  const usageInfo = await usageForFlow(root, args, { issue, tier, state });
  const receiptArgs = { ...args, issue, tier, tiers: tiersFor(issue, tier), usageInfo };
  const check = args.check ?? await receiptCheck(root, receiptArgs);
  await recordCheckState(root, issue, check);
  const { check: stored, ...result } = await generateReceipt(root, { ...receiptArgs, check });
  const checks = (result.summary.checks ?? []).map((check) => (check.status === 'failed' ? { ...check, fix: fixFor(check) } : check));
  const ctx = await flowContext(root, issue, { state, usage: usageInfo.usage, inputPath: args.inputPath });
  return { ...result, next: nextForReceipt({ ...result.summary, checks }, ctx) };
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

// Best-of-N candidates are attempts too (RF-12): they count in the cost of the
// accepted task.
export async function rankFlow(root, args = {}) {
  const result = await rankCandidates(root, args, runCheck);
  if (args.issue) await updateIssueState(root, args.issue, (state) => ({ ...state, candidates: (state.candidates ?? 0) + result.ranked.length }));
  return result;
}
