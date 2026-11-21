import { runCheck } from './checks.js';
import { start } from './start.js';
import { accept } from './accept.js';
import { generateReceipt } from './receipt.js';
import { doctorScore } from './doctor.js';
import { overview } from './overview.js';
import { oracleStrength } from './oracle.js';
import { verificationProof } from './verification.js';
import { readQuality, ruleEnabled } from './policy.js';
import { readPermissions } from './config.js';
import { readCeremony, tierPolicy } from './ceremony.js';
import { issueState, recordCheck } from './flow-state.js';
import { withFixes, fixFor } from './fixes.js';
import { nextForStart, nextForCheck, nextForAccept, nextForReceipt } from './next.js';
import { nextForDoctor } from './next-doctor.js';
import { detailOf, conciseCheck, conciseDoctor, conciseOverview, conciseStart } from './concise.js';

// Flow layer (spec 005): wraps the core flow capabilities with `next`, `fix`
// and `detail`, shared by the MCP tools and the CLI (parity). The core reports
// stay untouched, so the files they write (START.json, receipts) keep their
// 1.5.0 shape.

const issueOf = (args = {}) => args.issue ?? args.issueId ?? undefined;

async function proofContext(root) {
  const requireProof = ruleEnabled(await readQuality(root), 'require_verification_proof', false);
  return { requireProof, proof: requireProof ? await verificationProof(root) : null };
}

export async function flowContext(root, issue, state) {
  const ceremony = await readCeremony(root);
  const current = state ?? await issueState(root, issue);
  const tier = current.tier ?? ceremony.default_tier;
  const policy = tierPolicy(ceremony, tier);
  return {
    issue, tier, ceremony, bestOfN: policy.best_of_n,
    permissions: await readPermissions(root),
    failures: current.streak ? { ...current.streak, escalateAfter: ceremony.escalate_after } : null,
    ciRounds: { count: current.ciRounds ?? 0, cap: ceremony.ci_rounds },
    ...(await proofContext(root))
  };
}

export async function checkFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const issue = issueOf(args);
  const raw = await runCheck(root, args);
  const result = { ...raw, checks: withFixes(raw.checks) };
  const state = await recordCheck(root, issue, result, { ciRound: Boolean(args.ciRound) });
  const next = nextForCheck(result, await flowContext(root, issue, state));
  return detail === 'full' ? { ...result, next } : { ...conciseCheck(result), next };
}

export async function startFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const issue = issueOf(args);
  const report = await start(root, { issueId: issue, inputPath: args.inputPath, write: args.write !== false });
  const ctx = await flowContext(root, issue);
  const next = nextForStart(report, ctx);
  const body = { ...report, tier: ctx.tier };
  return detail === 'full' ? { ...body, next } : { ...conciseStart(body), next };
}

export async function acceptFlow(root, args = {}) {
  const issue = issueOf(args);
  const report = await accept(root, { inputPath: args.inputPath, write: args.write !== false, runTests: args.runTests !== false, issue });
  return { ...report, next: nextForAccept(report, await flowContext(root, issue)) };
}

export async function receiptFlow(root, args = {}) {
  const issue = issueOf(args);
  const result = await generateReceipt(root, { ...args, issue });
  const checks = (result.summary.checks ?? []).map((check) => (check.status === 'failed' ? { ...check, fix: fixFor(check) } : check));
  return { ...result, next: nextForReceipt({ ...result.summary, checks }, await flowContext(root, issue)) };
}

export async function doctorFlow(root, args = {}) {
  const detail = detailOf(args.detail);
  const doctor = await doctorScore(root, { checkUpdate: Boolean(args.checkUpdate), basic: Boolean(args.basic) });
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
