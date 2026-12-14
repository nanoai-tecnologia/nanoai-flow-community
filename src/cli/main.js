import path from 'node:path';
import { readFileSync } from 'node:fs';
import { parseArgs } from './args.js';
import { offeringForCli } from '../core/capabilities.js';
import { detectEdition } from '../core/edition.js';
import { helpRequest, renderHelpFor } from './help.js';
import { printFlow, flowArgs } from './flow-cli.js';
import { load, call } from './modules.js';
import { runScm } from './scm-cli.js';

// Core modules load per subcommand (./modules.js): help, the edition gate and
// argument parsing stay static and cheap; everything else is imported on use.

function print(data) {
  if (typeof data === 'string') console.log(data);
  else console.log(JSON.stringify(data, null, 2));
  return data ?? true;
}

function printWithExit(result, isOk) {
  print(result);
  if (!isOk(result)) process.exitCode = 1;
  return result;
}

function checkOptions(args) {
  return {
    skipProjectCommands: Boolean(args['skip-project-commands']),
    role: args.role,
    base: args.base,
    inputPath: args.input,
    // Omit `affected` unless a flag was given, so `nanoctl check --issue X` gets
    // the iterative default like MCP; `--full` forces the whole suite.
    ...(args.full ? { affected: false } : args.affected === undefined ? {} : { affected: Boolean(args.affected) })
  };
}

// Spec 007 C3: `receipt verify` exits 1 on a broken chain or an invalid signature.
function printVerify(report, args) {
  if (args.json) return printWithExit(report, (result) => result.status === 'passed');
  const broken = report.broken ? ` — elo quebrado: ${report.broken.store}, registro ${report.broken.position}: ${report.broken.reason}` : '';
  const stores = Object.entries(report.chain).map(([store, item]) => `  ${store}: ${item.records} registros${item.legacy ? ` (${item.legacy} legados)` : ''}`);
  console.log([`receipt verify: ${report.status}${broken}`, ...stores, ...(report.fix ?? []).map((line) => `  fix: ${line}`)].join('\n'));
  if (report.status !== 'passed') process.exitCode = 1;
  return report;
}

async function printStats(stats, args) {
  console.log(args.json ? JSON.stringify(stats, null, 2) : await call('receiptStats', 'renderStats', stats));
  return stats;
}

// `nanoctl inspect pqc [--json]` — crypto inventory for PQC-readiness (spec 009).
async function printInventory(root, args) {
  const inventory = await call('pqc', 'cryptoInventory', root);
  return print(args.json ? inventory : await call('pqc', 'renderInventory', inventory));
}

function receiptOptions(args) {
  const decisions = args.decisions ? JSON.parse(readFileSync(path.resolve(args.decisions), 'utf8')) : undefined;
  return { ...checkOptions(args), issue: args.issue, detail: args.detail, decisions, usageFile: args['usage-from'] ? path.resolve(args['usage-from']) : undefined };
}

async function workItemOptions(args) {
  return { spec: args.spec, milestone: args.milestone, tier: (await call('tier', 'validTier', args.tier)) ?? undefined };
}

function enterpriseNotice(cmd) {
  return `nano: "${cmd}" é um recurso da edição Enterprise. Instale o overlay Enterprise para habilitar. Saiba mais: https://nanoai.com.br`;
}

export async function main(argv) {
  const args = parseArgs(argv);
  const [cmd, sub, ...rest] = args._;
  const root = process.cwd();
  const helpFor = helpRequest(argv);
  if (helpFor) return help(root, helpFor.cmd);
  if (detectEdition(root) === 'community' && offeringForCli(cmd) === 'ENTERPRISE') {
    console.error(enterpriseNotice(cmd));
    process.exitCode = 2;
    return true;
  }
  const result = (await runCore(root, cmd, sub, rest, args))
    ?? (await runSquad(root, cmd, sub, rest, args))
    ?? (await runGovernance(root, cmd, sub, rest, args))
    ?? (await runScm(root, cmd, sub, args))
    ?? (await runAnalysis(root, cmd, sub, args));
  if (result === undefined) throw new Error(`Unknown command: ${cmd} ${sub ?? ''}`);
  return result;
}

async function runAnalysis(root, cmd, sub, args) {
  const opts = { deep: Boolean(args.deep), write: !args.json, inputPath: args.input };
  if (cmd === 'start') return printFlow(await call('flow', 'startFlow', root, { ...opts, ...flowArgs(args), issueId: sub ?? args.issue }), (result) => result.status !== 'failed', args);
  if (cmd === 'stacks' && args.detailed) return print(await call('stacks', 'detectStacksDetailed', root));
  if (cmd === 'stacks') return print((await call('stacks', 'detectStacks', root)).map(({ id, priority }) => ({ id, priority })));
  if (cmd === 'overview') return print(await call('flow', 'overviewFlow', root, { ...opts, detail: args.detail ?? 'full' }));
  if (cmd === 'graph') return graphCli(root, sub, args);
  return runReports(root, cmd, args, opts);
}

async function runReports(root, cmd, args, opts) {
  if (cmd === 'assess') return print(await call('assess', 'assess', root, opts));
  if (cmd === 'onboarding-score') return print(await call('onboarding', 'onboardingScore', root));
  if (cmd === 'onboarding') return print(await call('onboardingGuide', 'onboardingGuide', root, opts));
  if (cmd === 'bench') return print(await call('bench', 'bench', root, { ...opts, stack: args.stack }));
  if (cmd === 'observability') return printWithExit(await call('observability', 'observability', root, { run: Boolean(args.run) }), (result) => result.status !== 'failed');
  if (cmd === 'integrations') return printWithExit(await call('integrations', 'integrations', root, { run: Boolean(args.run), event: args.event }), (result) => result.status !== 'failed');
  if (cmd === 'trace') return printWithExit(await call('trace', 'trace', root, opts), (result) => result.status !== 'failed');
  if (cmd === 'accept') return printFlow(await call('flow', 'acceptFlow', root, { ...opts, ...abortArgs(args), issue: args.issue, runTests: !args['no-tests'] }), (result) => result.status !== 'failed', args);
  return undefined;
}

// Spec 007 RF-B3-5: `accept --abort "<motivo>" [--criteria CA-1,CA-2]`.
function abortArgs(args) {
  if (args.abort === undefined) return {};
  return { abort: true, reason: args.abort === true ? '' : String(args.abort), criteria: args.criteria };
}

async function graphCli(root, query, args) {
  const { graphQuery, renderGraph } = await load.graphQuery();
  const result = await graphQuery(root, { query, target: args._[2], depth: args.depth ? Number(args.depth) : undefined, base: args.base, budget: args.budget ? Number(args.budget) : undefined });
  return print(args.json ? result : renderGraph(result));
}

async function runGovernance(root, cmd, sub, rest, args) {
  if (cmd === 'memory' && sub === 'build') return print(await call('memory', 'memoryBuild', root));
  if (cmd === 'scaffold') return print(await call('scaffold', 'scaffoldRepo', root));
  if (cmd === 'hooks' && sub === 'install') return print(await call('hooks', 'installHooks', root));
  if (cmd === 'baseline' && sub === 'create') return print(await call('gates', 'createBaseline', root));
  if (cmd === 'scope' && sub === 'check') return printWithExit(await call('scope', 'checkScope', root, rest[0], args.base), (result) => result.status === 'passed');
  if (cmd === 'scope' && sub === 'roles') return print(await call('scope', 'listRoles', root));
  if (cmd === 'milestone' && sub === 'create') return print(await call('artifacts', 'createMilestone', root, rest.join(' ')));
  if (cmd === 'brief' && sub === 'create') return print(await call('artifacts', 'createBrief', root, rest.join(' ')));
  if (cmd === 'decision' && sub === 'add') return print(await call('artifacts', 'appendDecision', root, rest.join(' ')));
  if (cmd === 'change-request' && sub === 'review') return print(await call('artifacts', 'reviewChangeRequest', root, rest[0], args.state, args.note));
  return undefined;
}

async function runCore(root, cmd, sub, rest, args) {
  if (cmd === 'init') return print(await call('init', 'initProject', root, { ...args, dryRun: Boolean(args['dry-run']) }));
  if (cmd === 'inspect' && sub === 'pqc') return printInventory(root, args);
  if (cmd === 'detect' || cmd === 'inspect') return print(await call('inspect', 'inspectForCli', root, args));
  if (cmd === 'doctor') return doctor(root, args);
  if (cmd === 'commands' && sub === 'list') return print(await call('commands', 'listCommands', root));
  if (cmd === 'commands' && sub === 'run') return printWithExit(await call('affectedRun', 'runCatalogCommand', root, rest[0], { affected: Boolean(args.affected), base: args.base }), (result) => result.ok);
  if (cmd === 'check' && args.integrate) return printWithExit(await call('flow', 'integrateFlow', root, { issue: args.issue, skipProjectCommands: Boolean(args['skip-project-commands']) }), (result) => result.status !== 'failed');
  if (cmd === 'check') return printFlow(await call('flow', 'checkFlow', root, { ...checkOptions(args), ...flowArgs(args) }), (result) => result.status === 'passed', args);
  if (cmd === 'receipt') return runReceipt(root, sub, args);
  if (cmd === 'runtime' && sub === 'start') return call('runtime', 'startRuntime', root, Number(args.port ?? 7844));
  if (cmd === 'mcp') return (await call('mcp', 'startMcp', root)) ?? true;
  if (cmd === 'ci' && sub === 'generate') return generateCi(root, args.provider ?? 'local');
  if (cmd === 'emit') return print(await call('emitters', 'emit', root, { ide: args.ide, dryRun: Boolean(args['dry-run']) }));
  if (cmd === 'sbom') return print(await call('sbom', 'writeSbom', root) ?? { skipped: 'sem package-lock.json' });
  if (cmd === 'sync') return print(await call('sync', 'sync', root, { apply: Boolean(args.apply), force: Boolean(args.force) }));
  if (cmd === 'watch') return runWatch(root, sub, args);
  if (cmd === 'override') return print(sub === 'stats' ? await call('overrides', 'overrideStats', root) : await call('overrides', 'logOverride', root, rest.join(' '), { issue: args.issue, finding: args.finding }));
  if (cmd === 'evolve') return runEvolve(root, sub, args);
  return undefined;
}

// Spec 007 C1: `evolve scan [--top N]` | `evolve verify --issue <id>` (exit 1 = verdict asks a human).
async function runEvolve(root, sub, args) {
  if (sub === 'scan') return print(await call('evolution', 'evolveScan', root, { top: args.top }));
  if (sub === 'verify') return printWithExit(await call('evolution', 'evolveVerify', root, { issue: args.issue }), (result) => result.status === 'passed');
  throw new Error('evolve: use "evolve scan [--top N]" ou "evolve verify --issue <id>" (nanoctl evolve --help)');
}

async function runReceipt(root, sub, args) {
  if (sub === 'migrate') return print(await call('flow', 'receiptFlow', root, { migrate: true }));
  if (sub === 'otel') return print(await call('flow', 'receiptFlow', root, { otel: true }));
  if (sub === 'evidence') return print(await call('flow', 'receiptFlow', root, { evidence: true, issue: args.issue }));
  if (sub === 'verify') return printVerify(await call('flow', 'receiptFlow', root, { verify: true }), args);
  if (sub === 'stats') return printStats(await call('flow', 'receiptFlow', root, { stats: true, by: args.by, since: args.since }), args);
  return printFlow(await call('flow', 'receiptFlow', root, receiptOptions(args)), (result) => result.summary.status === 'passed', args);
}

async function runWatch(root, sub, args) {
  const { watch, startDaemon, watchStatus } = await load.watch();
  if (sub === 'status') return print(await watchStatus(root));
  if (args.daemon) return print(startDaemon(root));
  const { runCheck } = await load.checks();
  await watch(root, (event) => print(event), { check: runCheck });
  return true;
}

async function runSquad(root, cmd, sub, rest, args) {
  if (cmd === 'spec' && sub === 'create') return print(await call('specs', 'createSpec', root, rest.join(' ')));
  if (cmd === 'spec' && sub === 'list') return print(await call('specs', 'listSpecs', root));
  if (cmd === 'adr' && sub === 'create') return print(await call('adr', 'createAdr', root, rest.join(' ')));
  if (cmd === 'worktree' && sub === 'create') return print(await call('git', 'createWorktree', root, rest[0], rest[1], rest.slice(2).join(' ')));
  if (cmd === 'work-item' && sub === 'create') return print(await call('workItems', 'createWorkItem', root, rest.join(' '), await workItemOptions(args)));
  if (cmd === 'work-item' && sub === 'decompose') return print(await call('workItems', 'decomposeWorkItem', root, rest.join(' '), await workItemOptions(args)));
  if (cmd === 'change-request' && sub === 'create') return print(await call('scm', 'createChangeRequest', root, args.provider, args));
  return undefined;
}

async function generateCi(root, provider) {
  const file = await call('ci', 'renderCi', provider);
  await call('fs', 'writeText', `${root}/${file.path}`, file.content);
  return print(file);
}

// Full doctor in every edition (ADR 0008 §2): five-level maturity, local
// history (--save) and update check.
async function doctor(root, args = {}) {
  const detected = await call('detect', 'detectProject', root);
  if (!detected.hasNano) return print({ node: process.version, project: detected, suggestions: ['Run: nanoctl init --yes'] });
  const checkUpdate = Boolean(args['check-update']);
  if (args.detail === 'concise') return print(await call('flow', 'doctorFlow', root, { checkUpdate, detail: 'concise' }));
  const score = await call('flow', 'doctorFlow', root, { checkUpdate, detail: 'full' });
  const notice = await call('kernelUpdate', 'renderUpdateNotice', score.update);
  if (notice) console.log(notice);
  if (args.save) await saveDoctorHistory(root, score);
  return print({ node: process.version, project: detected, maturity: `${score.level}/5 — ${score.levelName}`, score: `${score.score}/100`, passed: `${score.passed}/${score.total}`, saved: Boolean(args.save), missing: score.missing, advisories: score.advisories, checks: score.checks, next: score.next });
}

async function saveDoctorHistory(root, score) {
  const onboarding = await call('onboarding', 'onboardingScore', root);
  await call('history', 'appendHistory', root, { score: score.score, level: score.level, onboarding: onboarding.score });
}

function help(root, cmd) {
  console.log(renderHelpFor(root, cmd));
  return true;
}
