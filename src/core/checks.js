import path from 'node:path';
import { readText, exists } from './fs.js';
import { readQuality, readSecurity, readArchitecture, numericRule, ruleEnabled, isCodeFile, excludePaths } from './policy.js';
import { analyzableFiles } from './sources.js';
import { runCommand } from './runner.js';
import { listCommands } from './commands.js';
import { secretScan, debugScan, injectionScan } from './scan.js';
import { contractsGate, specLinkGate, agentsGate, branchGate, contextFiles, contextCacheGate, contextBudgetGate, contextFreshGate } from './governance.js';
import { readBaseline, applyBaseline, writeBaseline, violationSignatures } from './baseline.js';
import { checkScope } from './scope.js';
import { doctorScore } from './doctor.js';
import { trace } from './trace.js';
import { accept } from './accept.js';
import { analyzeFileFunctions } from './analyzers/index.js';
import { neutralityGate } from './neutrality.js';
import { observability } from './observability.js';
import { oracleStrength } from './oracle.js';
import { verificationProof } from './verification.js';
import { prepareAffected } from './affected-run.js';
import { tamperGate } from './tamper.js';

async function checkFile(root, file, maxFile, maxFn) {
  const text = await readText(file);
  const rel = path.relative(root, file);
  const checks = [];
  const lines = text.split(/\r?\n/).length;
  if (lines > maxFile) checks.push({ name: `file:${rel}`, status: 'failed', message: `${lines} linhas`, confidence: 'exact' });
  for (const fail of analyzeFileFunctions(file, text, maxFn)) checks.push(functionFailure(rel, fail));
  return checks;
}

// The signature uses the function NAME, not the line, so an edit above the
// function does not turn an accepted violation into a new one. `legacy` keeps
// the line-based signature so baselines written before this change are still
// honoured; without it every project would see its accepted exceptions go red
// at once after upgrading. An anonymous function falls back to the line: it is
// the only identity it has.
function functionFailure(rel, fail) {
  return {
    name: `function:${rel}:${fail.name ?? fail.line}`,
    legacy: `function:${rel}:${fail.line}`,
    status: 'failed',
    message: `${fail.length} linhas`,
    line: fail.line,
    confidence: fail.confidence,
    analyzer: fail.analyzer
  };
}

async function staticChecks(root, quality) {
  const maxFile = numericRule(quality, 'max_file_lines', 300);
  const maxFn = numericRule(quality, 'max_function_lines', 20);
  const files = (await analyzableFiles(root, excludePaths(quality))).filter(isCodeFile);
  const checks = [];
  for (const file of files) checks.push(...await checkFile(root, file, maxFile, maxFn));
  return checks;
}

function summary(name, checks, prefix) {
  return { name, status: checks.some((check) => check.name.startsWith(prefix) && check.status === 'failed') ? 'failed' : 'passed' };
}

function secretAllowlist(security) {
  const rule = security?.rules?.secret_scan;
  return Array.isArray(rule?.allowlist) ? rule.allowlist : [];
}

async function policyGates(root, quality, security, architecture) {
  const checks = [];
  if (ruleEnabled(security, 'secret_scan', true)) checks.push(await secretScan(root, secretAllowlist(security)));
  if (ruleEnabled(quality, 'no_debug_code', true)) checks.push(await debugScan(root));
  if (ruleEnabled(security, 'prompt_injection_scan', true)) checks.push(await injectionScan(root));
  checks.push(await contractsGate(root));
  checks.push(await specLinkGate(root, architecture));
  checks.push(await agentsGate(root));
  checks.push(await branchGate(root, architecture));
  const emitted = await contextFiles(root);
  for (const gate of [contextCacheGate, contextBudgetGate, contextFreshGate]) checks.push(await gate(root, quality, emitted));
  checks.push(await neutralityGate(root));
  const operations = await observability(root);
  checks.push({ name: 'operations:observability', status: operations.status === 'failed' ? 'failed' : 'passed', report: operations });
  return checks;
}

async function capabilityChecks(root, options) {
  const common = { input: options.traceInput, inputPath: options.inputPath, optional: true, write: Boolean(options.writeCapabilityReports) };
  const doctor = await doctorScore(root);
  const oracle = await oracleStrength(root);
  const traceReport = await trace(root, common);
  const acceptReport = await accept(root, { ...common, runTests: !options.skipProjectCommands, memo: options.memo, measureIssue: options.issue, base: options.base, tiers: options.tiers, tamper: false });
  const observabilityReport = await observability(root);
  const checks = [
    { name: 'capability:doctor', status: doctor.score === 100 ? 'passed' : 'warning', score: doctor.score, level: doctor.level, missing: doctor.missing },
    { name: 'capability:oracle', status: oracle.score === 100 ? 'passed' : 'warning', score: oracle.score, missing: oracle.missing },
    { name: 'capability:trace', status: traceReport.status, summary: traceReport.summary, gaps: traceReport.gaps },
    { name: 'capability:accept', status: acceptReport.status, summary: acceptReport.summary, gaps: acceptReport.gaps },
    { name: 'capability:observability', status: observabilityReport.status === 'failed' ? 'failed' : 'passed', findings: observabilityReport.findings }
  ];
  return { checks, capabilities: { doctor, oracle, trace: traceReport, accept: acceptReport, observability: observabilityReport } };
}

// With a memo, reuses what the composed `check`/accept already ran in this invocation.
async function commandGate(root, options, name, gateName) {
  const result = await runCommand(root, name, { memo: options.memo });
  const gate = { name: gateName, status: result.ok ? 'passed' : 'failed', message: result.ok ? undefined : `comando ${name} falhou (exit ${result.code})` };
  return result.reused ? { ...gate, reused: true } : gate;
}

async function catalogGate(root, options, name, gateName, checks) {
  if (options.skipProjectCommands) return;
  const commands = await listCommands(root);
  if (commands[name]) checks.push(await commandGate(root, options, name, gateName));
}

async function scopeGate(root, options, checks) {
  if (!options.role) return;
  try {
    const result = await checkScope(root, options.role, options.base);
    checks.push({ name: `agents:scope:${options.role}`, status: result.status, violations: result.violations });
  } catch (error) {
    checks.push({ name: `agents:scope:${options.role}`, status: 'failed', message: error.message });
  }
}

// A full run (project commands) is its own proof: requiring an earlier receipt
// there would make the first proof unreachable. Only the fast check needs it.
async function verificationProofGate(root, quality, checks, options = {}) {
  if (!ruleEnabled(quality, 'require_verification_proof', false)) return;
  if (!options.skipProjectCommands) {
    checks.push({ name: 'verification:proof', status: 'passed', message: 'prova gerada nesta execução (comandos do projeto)' });
    return;
  }
  const proof = await verificationProof(root);
  checks.push({ name: 'verification:proof', status: proof.proven ? 'passed' : 'failed', message: proof.proven ? undefined : proof.reason });
}

async function coverageGate(root, quality, options, checks) {
  if (options.skipProjectCommands || !quality?.rules?.min_coverage?.enabled) return;
  const commands = await listCommands(root);
  if (!commands.coverage) {
    checks.push({ name: 'quality:coverage', status: 'failed', message: 'policy min_coverage ativa, mas catálogo não tem comando "coverage"' });
    return;
  }
  checks.push(await commandGate(root, options, 'coverage', 'quality:coverage'));
}

async function initialChecks(root, quality, security, architecture, capabilities) {
  const baseline = await readBaseline(root);
  const staticViolations = applyBaseline(await staticChecks(root, quality), baseline);
  const policies = await policyGates(root, quality, security, architecture);
  const protectedNames = new Set(['architecture:neutrality', 'operations:observability']);
  const regularPolicies = policies.filter((check) => !protectedNames.has(check.name));
  const protectedPolicies = policies.filter((check) => protectedNames.has(check.name));
  return [
    ...capabilities.checks,
    summary('static:file-lines', staticViolations, 'file:'),
    summary('static:function-lines', staticViolations, 'function:'),
    ...staticViolations.filter((check) => check.status === 'failed'),
    ...applyBaseline(regularPolicies, baseline),
    ...protectedPolicies
  ];
}

async function appendExecutionGates(root, quality, options, checks) {
  const projectReady = await exists(path.join(root, '.nano/project.yml'));
  checks.push({ name: 'nano:project', status: projectReady ? 'passed' : 'failed' });
  await scopeGate(root, options, checks);
  await verificationProofGate(root, quality, checks, options);
  checks.push(await tamperGate(root, { issue: options.issue, base: options.base }));
  if (!options.skipProjectCommands && projectReady) await runProjectCommand(root, options, checks);
  await coverageGate(root, quality, options, checks);
  await catalogGate(root, options, 'audit', 'security:dependencies', checks);
  await catalogGate(root, options, 'e2e', 'quality:e2e-smoke', checks);
  if (!options.skipProjectCommands) {
    const report = await observability(root, { run: true });
    checks.push({ name: 'operations:observability-evidence', status: report.status === 'failed' ? 'failed' : 'passed', report });
  }
}

function checkResult(capabilities, checks, options) {
  const failed = checks.some((check) => check.status === 'failed');
  return { schemaVersion: '1.0', status: failed ? 'failed' : 'passed', exitCode: failed ? 1 : 0, projectCommandsRun: !options.skipProjectCommands, capabilities: capabilities.capabilities, checks };
}

export async function runCheck(root, options = {}) {
  const quality = await readQuality(root);
  const security = await readSecurity(root);
  const architecture = await readArchitecture(root);
  // Each command runs at most once per invocation; gates and accept reuse the
  // result (spec 004). `reuse_check_results: {enabled: false}` turns it off.
  const run = { ...options, memo: ruleEnabled(quality, 'reuse_check_results', true) ? new Map() : undefined };
  // `--affected` (spec 006): primes the memo with the affected subset run.
  const affected = options.affected && !options.skipProjectCommands ? await prepareAffected(root, run, quality) : null;
  const capabilities = await capabilityChecks(root, run);
  const checks = await initialChecks(root, quality, security, architecture, capabilities);
  await appendExecutionGates(root, quality, run, checks);
  return { ...checkResult(capabilities, checks, options), ...(affected ? { affected } : {}) };
}

export async function createBaseline(root) {
  const check = await runCheck(root, { skipProjectCommands: true });
  const existing = await readBaseline(root);
  return writeBaseline(root, [...(existing ?? []), ...violationSignatures(check.checks)]);
}

async function runProjectCommand(root, options, checks) {
  try {
    const result = await runCommand(root, options.command ?? 'check', { memo: options.memo });
    const message = result.failed?.length ? `falharam: ${result.failed.join(', ')}` : undefined;
    checks.push({ name: 'commands:check', status: result.ok ? 'passed' : 'failed', message, result });
  } catch (error) {
    checks.push({ name: 'commands:check', status: 'failed', message: error.message });
  }
}
