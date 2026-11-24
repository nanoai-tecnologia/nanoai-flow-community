import { readQuality, ruleEnabled } from './policy.js';
import { doctorScore } from './doctor.js';
import { trace } from './trace.js';
import { accept } from './accept.js';
import { observability } from './observability.js';
import { oracleStrength } from './oracle.js';
import { prepareAffected } from './affected-run.js';
import { runGates } from './gates.js';
import { treeState } from './tree-state.js';
import { primeCacheMemo, flushResultCache, withCacheReport, FRESH } from './check-cache.js';

// `check` = capability reports (doctor, oracle, trace, accept, observability)
// + every gate (gates.js) + the --affected priming. The gates live apart so
// that a test of one gate does not import doctor/accept/trace (spec 006).

async function capabilityChecks(root, options) {
  const common = { input: options.traceInput, inputPath: options.inputPath, optional: true, write: Boolean(options.writeCapabilityReports) };
  // Independent reports (each writes its own file, if any): run together.
  const [doctor, oracle, traceReport, acceptReport, observabilityReport] = await Promise.all([
    doctorScore(root),
    oracleStrength(root),
    trace(root, common),
    // Tamper, oracle snapshot and tree state are gates of this same check (gates.js).
    accept(root, { ...common, runTests: !options.skipProjectCommands, memo: options.memo, measureIssue: options.issue, base: options.base, tiers: options.tiers, tamper: false, verifyState: false }),
    observability(root)
  ]);
  const checks = [
    { name: 'capability:doctor', status: doctor.score === 100 ? 'passed' : 'warning', score: doctor.score, level: doctor.level, missing: doctor.missing },
    { name: 'capability:oracle', status: oracle.score === 100 ? 'passed' : 'warning', score: oracle.score, missing: oracle.missing },
    { name: 'capability:trace', status: traceReport.status, summary: traceReport.summary, gaps: traceReport.gaps },
    { name: 'capability:accept', status: acceptReport.status, summary: acceptReport.summary, gaps: acceptReport.gaps },
    { name: 'capability:observability', status: observabilityReport.status === 'failed' ? 'failed' : 'passed', findings: observabilityReport.findings }
  ];
  return { checks, capabilities: { doctor, oracle, trace: traceReport, accept: acceptReport, observability: observabilityReport } };
}

// One check invocation. Each command runs at most once per invocation; gates
// and accept reuse the result (spec 004; `reuse_check_results: {enabled: false}`
// turns it off). The tree the check verifies (spec 007, RF-A4-1) is the one
// before any command runs, so a command that writes into the tree cannot race
// it. A CI round re-runs for real: a cached green would hide the red CI (B1).
function checkRun(root, options, quality) {
  const run = { ...options, memo: ruleEnabled(quality, 'reuse_check_results', true) ? new Map() : undefined };
  run.treeState = treeState(root);
  primeCacheMemo(run.memo, run.treeState);
  // Spec 007 C3 (RF-C3-8): a receipt under require_signature never rests on a cached result.
  if (options.ciRound || options.freshCache) run.memo?.set(FRESH, true);
  return run;
}

export async function runCheck(root, options = {}) {
  const quality = await readQuality(root);
  const run = checkRun(root, options, quality);
  // The fast check runs no command: there the tree state overlaps the gates.
  if (!options.skipProjectCommands) await run.treeState;
  // `--affected` (spec 006): primes the memo with the affected subset run.
  const affected = options.affected && !options.skipProjectCommands ? await prepareAffected(root, run, quality) : null;
  const capabilities = await capabilityChecks(root, run);
  const result = await runGates(root, run, capabilities);
  // Spec 007, B1: green results are stored once the check saw an unmoved tree.
  await flushResultCache(root, run.memo);
  return { ...withCacheReport(result, run.memo), ...(affected ? { affected } : {}) };
}

// The check a receipt records: same as `check`, writing the capability reports.
export function receiptCheck(root, options = {}) {
  return runCheck(root, { ...options, writeCapabilityReports: true });
}

