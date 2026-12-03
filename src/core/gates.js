import path from 'node:path';
import { readText, exists } from './fs.js';
import { readQuality, readSecurity, readArchitecture, numericRule, ruleEnabled, isCodeFile, excludePaths } from './policy.js';
import { analyzableFiles } from './sources.js';
import { runCommand } from './runner.js';
import { listCommands } from './commands.js';
import { secretScan, debugScan, injectionScan } from './scan.js';
import { contractsGate, specLinkGate, agentsGate, branchGate, contextFiles, contextCacheGate, contextBudgetGate, contextFreshGate, contextConditionalGate, contextMcpBudgetGate } from './governance.js';
import { readBaseline, applyBaseline, writeBaseline, violationSignatures } from './baseline.js';
import { checkScope } from './scope.js';
import { subtaskScopeGate } from './dag-scope.js';
import { analyzeFileFunctions } from './analyzers/index.js';
import { neutralityGate } from './neutrality.js';
import { observability } from './observability.js';
import { verificationProof } from './verification.js';
import { tamperGate } from './tamper.js';
import { depsGate } from './deps-verify.js';
import { lockGate, mcpVersionGate } from './config-lock.js';
import { snapshotChecks } from './integrity.js';
import { hiddenGitGate } from './hidden-git.js';
import { treeState } from './tree-state.js';
import { classified } from './failure-class.js';
// The gates of `check` (static, policy, governance, execution), without the
// capability reports and the --affected priming that checks.js adds on top.
// Split so a test of one gate imports only what gates need: the code graph stops
// tying every gate test to doctor, accept and trace (spec 006, CA-15). runCheck
// (checks.js) is still the one entry point of the real `check`.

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

async function staticChecks(root, quality, listed) {
  const maxFile = numericRule(quality, 'max_file_lines', 300);
  const maxFn = numericRule(quality, 'max_function_lines', 20);
  const files = listed.filter(isCodeFile);
  // Reads overlap; the result keeps the listing order.
  return (await Promise.all(files.map((file) => checkFile(root, file, maxFile, maxFn)))).flat();
}

function summary(name, checks, prefix) {
  return { name, status: checks.some((check) => check.name.startsWith(prefix) && check.status === 'failed') ? 'failed' : 'passed' };
}

function secretAllowlist(security) {
  const rule = security?.rules?.secret_scan;
  return Array.isArray(rule?.allowlist) ? rule.allowlist : [];
}

async function contextGates(root, quality) {
  const emitted = await contextFiles(root);
  return Promise.all([contextCacheGate, contextBudgetGate, contextFreshGate, contextConditionalGate, contextMcpBudgetGate].map((gate) => gate(root, quality, emitted)));
}

async function observabilityGate(root) {
  const operations = await observability(root);
  return { name: 'operations:observability', status: operations.status === 'failed' ? 'failed' : 'passed', report: operations };
}

// The policy gates only read the tree (the file listing is shared, so running
// them together adds no git call). They run concurrently; the result keeps the
// historical order, which is what baselines and reports rely on.
async function policyGates(root, quality, security, architecture, files) {
  const pending = [
    ruleEnabled(security, 'secret_scan', true) ? secretScan(root, secretAllowlist(security), { files }) : null,
    ruleEnabled(quality, 'no_debug_code', true) ? debugScan(root, { files }) : null,
    ruleEnabled(security, 'prompt_injection_scan', true) ? injectionScan(root, { files }) : null,
    contractsGate(root),
    specLinkGate(root, architecture),
    agentsGate(root),
    branchGate(root, architecture),
    contextGates(root, quality),
    neutralityGate(root),
    observabilityGate(root)
  ];
  return (await Promise.all(pending)).filter(Boolean).flat();
}

// With a memo, reuses what the composed `check`/accept already ran in this invocation.
async function commandGate(root, options, name, gateName) {
  const result = await runCommand(root, name, { memo: options.memo });
  const gate = classified({ name: gateName, status: result.ok ? 'passed' : 'failed', message: result.ok ? undefined : `comando ${name} falhou (exit ${result.code})` }, result, name);
  return result.reused ? { ...gate, reused: true } : gate;
}

async function catalogGate(root, options, name, gateName, checks) {
  if (options.skipProjectCommands) return;
  const commands = await listCommands(root);
  if (commands[name]) checks.push(await commandGate(root, options, name, gateName));
}

// Role scope (`--role`) and, for a subtask of a decomposed issue, its owned globs (spec 007 C2).
async function scopeGate(root, options, checks) {
  await subtaskScopeGate(root, options, checks);
  if (!options.role) return;
  const result = await checkScope(root, options.role, options.base).catch((error) => ({ status: 'failed', message: error.message }));
  checks.push({ name: `agents:scope:${options.role}`, status: result.status, ...(result.message ? { message: result.message } : { violations: result.violations }) });
}

// A full run (project commands) is its own proof: requiring an earlier receipt
// there would make the first proof unreachable. Only the fast check needs it.
async function verificationProofGate(root, quality, checks, options = {}) {
  if (!ruleEnabled(quality, 'require_verification_proof', false)) return;
  if (!options.skipProjectCommands) {
    checks.push({ name: 'verification:proof', status: 'passed', message: 'prova gerada nesta execução (comandos do projeto)' });
    return;
  }
  const proof = await verificationProof(root, { state: options.treeState });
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
  // One listing for the size gates and the three scans (each listing is a git call).
  const [baseline, files] = await Promise.all([readBaseline(root), analyzableFiles(root, excludePaths(quality))]);
  const [sizeChecks, policies] = await Promise.all([staticChecks(root, quality, files), policyGates(root, quality, security, architecture, files)]);
  const staticViolations = applyBaseline(sizeChecks, baseline);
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
  checks.push(await tamperGate(root, { issue: options.issue, base: options.base, memo: options.memo }));
  checks.push(await hiddenGitGate(root)); // spec 008 F3: hidden must not be recoverable from the worktree git
  checks.push(...await snapshotChecks(root, options.issue, { base: options.base, memo: options.memo }));
  if (!options.skipProjectCommands && projectReady) await runProjectCommand(root, options, checks);
  await coverageGate(root, quality, options, checks);
  await catalogGate(root, options, 'audit', 'security:dependencies', checks);
  checks.push(await depsGate(root), await lockGate(root, quality), await mcpVersionGate(root, quality)); // spec 008: deps-verify (09-1) + emitted-config lockfile & MCP pinned (08-6)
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

async function runProjectCommand(root, options, checks) {
  try {
    const result = await runCommand(root, options.command ?? 'check', { memo: options.memo });
    const message = result.failed?.length ? `falharam: ${result.failed.join(', ')}` : undefined;
    checks.push(classified({ name: 'commands:check', status: result.ok ? 'passed' : 'failed', message, result }, result, options.command ?? 'check'));
  } catch (error) {
    checks.push(classified({ name: 'commands:check', status: 'failed', message: error.message }, { ok: false, error: error.message }));
  }
}

const NO_CAPABILITIES = { checks: [], capabilities: undefined };

// Runs every gate. `capabilities` ({ checks, capabilities }) comes first in the
// result, as in runCheck; `options.memo` is reused when given (shared with accept).
export async function runGates(root, options = {}, capabilities = NO_CAPABILITIES) {
  const quality = await readQuality(root);
  const security = await readSecurity(root);
  const architecture = await readArchitecture(root);
  const base = 'memo' in options ? options : { ...options, memo: ruleEnabled(quality, 'reuse_check_results', true) ? new Map() : undefined };
  const run = { ...base, treeState: base.treeState ?? treeState(root) };
  const checks = await initialChecks(root, quality, security, architecture, capabilities);
  await appendExecutionGates(root, quality, run, checks);
  return { ...checkResult(capabilities, checks, options), stateId: (await run.treeState).stateId };
}

// Accepts today's static/policy violations. Capability reports are left out on
// purpose: the baseline is never applied to them (see initialChecks).
export async function createBaseline(root) {
  const check = await runGates(root, { skipProjectCommands: true });
  const existing = await readBaseline(root);
  return writeBaseline(root, [...(existing ?? []), ...violationSignatures(check.checks)]);
}
