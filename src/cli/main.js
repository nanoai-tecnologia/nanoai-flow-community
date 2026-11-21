import path from 'node:path';
import { readFileSync } from 'node:fs';
import { parseArgs } from './args.js';
import { renderStats } from '../core/receipt-stats.js';
import { detectProject } from '../core/detect.js';
import { initProject } from '../core/init.js';
import { listCommands } from '../core/commands.js';
import { runCommand } from '../core/runner.js';
import { createBaseline } from '../core/checks.js';
import { startRuntime } from '../core/runtime.js';
import { startMcp } from '../core/mcp.js';
import { renderCi } from '../core/ci.js';
import { createWorkItem, decomposeWorkItem } from '../core/work-items.js';
import { createChangeRequest } from '../core/scm.js';
import { createSpec, listSpecs } from '../core/specs.js';
import { createAdr } from '../core/adr.js';
import { createWorktree } from '../core/git.js';
import { installHooks } from '../core/hooks.js';
import { checkScope, listRoles } from '../core/scope.js';
import { createMilestone, createBrief, appendDecision, reviewChangeRequest } from '../core/artifacts.js';
import { scaffoldRepo } from '../core/scaffold.js';
import { emit } from '../core/emitters.js';
import { sync } from '../core/sync.js';
import { watch, startDaemon } from '../core/watch.js';
import { detectStacks, detectStacksDetailed } from '../core/stacks.js';
import { assess } from '../core/assess.js';
import { onboardingScore } from '../core/onboarding.js';
import { onboardingGuide } from '../core/onboarding-guide.js';
import { bench } from '../core/bench.js';
import { appendHistory } from '../core/history.js';
import { logOverride, overrideStats } from '../core/overrides.js';
import { watchStatus } from '../core/watch.js';
import { writeText } from '../core/fs.js';
import { renderHelp, renderCommandHelp, offeringForCli } from '../core/capabilities.js';
import { detectEdition } from '../core/edition.js';
import { renderUpdateNotice } from '../core/kernel-update.js';
import { trace } from '../core/trace.js';
import { observability } from '../core/observability.js';
import { integrations } from '../core/integrations.js';
import { inspectForCli } from '../core/inspect.js';
import { graphQuery, renderGraph } from '../core/graph-query.js';
import { memoryBuild } from '../core/memory.js';
import { checkFlow, startFlow, acceptFlow, receiptFlow, doctorFlow, overviewFlow } from '../core/flow.js';
import { printFlow, flowArgs } from './flow-cli.js';
import { validTier } from '../core/tier.js';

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
    affected: Boolean(args.affected)
  };
}

function printStats(stats, args) {
  console.log(args.json ? JSON.stringify(stats, null, 2) : renderStats(stats));
  return stats;
}

function receiptOptions(args) {
  const decisions = args.decisions ? JSON.parse(readFileSync(path.resolve(args.decisions), 'utf8')) : undefined;
  return { ...checkOptions(args), issue: args.issue, detail: args.detail, decisions, usageFile: args['usage-from'] ? path.resolve(args['usage-from']) : undefined };
}

function workItemOptions(args) {
  return { spec: args.spec, milestone: args.milestone, tier: validTier(args.tier) ?? undefined };
}

function enterpriseNotice(cmd) {
  return `nano: "${cmd}" é um recurso da edição Enterprise. Instale o overlay Enterprise para habilitar. Saiba mais: https://nanoai.com.br`;
}

export async function main(argv) {
  const args = parseArgs(argv);
  const [cmd, sub, ...rest] = args._;
  const root = process.cwd();
  if (!cmd || cmd === 'help' || args.help) return help(root, cmd === 'help' ? sub : cmd);
  if (detectEdition(root) === 'community' && offeringForCli(cmd) === 'ENTERPRISE') {
    console.error(enterpriseNotice(cmd));
    process.exitCode = 2;
    return true;
  }
  const result = (await runCore(root, cmd, sub, rest, args))
    ?? (await runSquad(root, cmd, sub, rest, args))
    ?? (await runGovernance(root, cmd, sub, rest, args))
    ?? (await runAnalysis(root, cmd, sub, args));
  if (result === undefined) throw new Error(`Unknown command: ${cmd} ${sub ?? ''}`);
  return result;
}

async function runAnalysis(root, cmd, sub, args) {
  const opts = { deep: Boolean(args.deep), write: !args.json, inputPath: args.input };
  if (cmd === 'start') return printFlow(await startFlow(root, { ...opts, ...flowArgs(args), issueId: sub ?? args.issue }), (result) => result.status !== 'failed', args);
  if (cmd === 'stacks' && args.detailed) return print(await detectStacksDetailed(root));
  if (cmd === 'stacks') return print((await detectStacks(root)).map(({ id, priority }) => ({ id, priority })));
  if (cmd === 'overview') return print(await overviewFlow(root, { ...opts, detail: args.detail ?? 'full' }));
  if (cmd === 'graph') return graphCli(root, sub, rest, args);
  if (cmd === 'assess') return print(await assess(root, opts));
  if (cmd === 'onboarding-score') return print(await onboardingScore(root));
  if (cmd === 'onboarding') return print(await onboardingGuide(root, opts));
  if (cmd === 'bench') return print(await bench(root, { ...opts, stack: args.stack }));
  if (cmd === 'observability') return printWithExit(await observability(root, { run: Boolean(args.run) }), (result) => result.status !== 'failed');
  if (cmd === 'integrations') return printWithExit(await integrations(root, { run: Boolean(args.run), event: args.event }), (result) => result.status !== 'failed');
  if (cmd === 'trace') return printWithExit(await trace(root, opts), (result) => result.status !== 'failed');
  if (cmd === 'accept') return printFlow(await acceptFlow(root, { ...opts, issue: args.issue, runTests: !args['no-tests'] }), (result) => result.status !== 'failed', args);
  return undefined;
}

async function graphCli(root, query, rest, args) {
  const result = await graphQuery(root, { query, target: rest[0], depth: args.depth ? Number(args.depth) : undefined, base: args.base, budget: args.budget ? Number(args.budget) : undefined });
  return print(args.json ? result : renderGraph(result));
}

async function runGovernance(root, cmd, sub, rest, args) {
  if (cmd === 'memory' && sub === 'build') return print(await memoryBuild(root));
  if (cmd === 'scaffold') return print(await scaffoldRepo(root));
  if (cmd === 'hooks' && sub === 'install') return print(await installHooks(root));
  if (cmd === 'baseline' && sub === 'create') return print(await createBaseline(root));
  if (cmd === 'scope' && sub === 'check') return printWithExit(await checkScope(root, rest[0], args.base), (result) => result.status === 'passed');
  if (cmd === 'scope' && sub === 'roles') return print(await listRoles(root));
  if (cmd === 'milestone' && sub === 'create') return print(await createMilestone(root, rest.join(' ')));
  if (cmd === 'brief' && sub === 'create') return print(await createBrief(root, rest.join(' ')));
  if (cmd === 'decision' && sub === 'add') return print(await appendDecision(root, rest.join(' ')));
  if (cmd === 'change-request' && sub === 'review') return print(await reviewChangeRequest(root, rest[0], args.state, args.note));
  return undefined;
}

async function runCore(root, cmd, sub, rest, args) {
  if (cmd === 'init') return print(await initProject(root, { ...args, dryRun: Boolean(args['dry-run']) }));
  if (cmd === 'detect' || cmd === 'inspect') return print(await inspectForCli(root, args));
  if (cmd === 'doctor') return doctor(root, args);
  if (cmd === 'commands' && sub === 'list') return print(await listCommands(root));
  if (cmd === 'commands' && sub === 'run') return printWithExit(await runCommand(root, rest[0]), (result) => result.ok);
  if (cmd === 'check') return printFlow(await checkFlow(root, { ...checkOptions(args), ...flowArgs(args) }), (result) => result.status === 'passed', args);
  if (cmd === 'receipt' && sub === 'migrate') return print(await receiptFlow(root, { migrate: true }));
  if (cmd === 'receipt' && sub === 'stats') return printStats(await receiptFlow(root, { stats: true, by: args.by, since: args.since }), args);
  if (cmd === 'receipt') return printFlow(await receiptFlow(root, receiptOptions(args)), (result) => result.summary.status === 'passed', args);
  if (cmd === 'runtime' && sub === 'start') return startRuntime(root, Number(args.port ?? 7844));
  if (cmd === 'mcp') return startMcp(root) ?? true;
  if (cmd === 'ci' && sub === 'generate') return generateCi(root, args.provider ?? 'local');
  if (cmd === 'emit') return print(await emit(root, { ide: args.ide, dryRun: Boolean(args['dry-run']) }));
  if (cmd === 'sync') return print(await sync(root, { apply: Boolean(args.apply), force: Boolean(args.force) }));
  if (cmd === 'watch') return runWatch(root, sub, args);
  if (cmd === 'override' && sub === 'add') return print(await logOverride(root, rest.join(' '), { issue: args.issue, finding: args.finding }));
  if (cmd === 'override' && sub === 'stats') return print(await overrideStats(root));
  return undefined;
}

async function runWatch(root, sub, args) {
  if (sub === 'status') return print(await watchStatus(root));
  if (args.daemon) return print(startDaemon(root));
  await watch(root, (event) => print(event));
  return true;
}

async function runSquad(root, cmd, sub, rest, args) {
  if (cmd === 'spec' && sub === 'create') return print(await createSpec(root, rest.join(' ')));
  if (cmd === 'spec' && sub === 'list') return print(await listSpecs(root));
  if (cmd === 'adr' && sub === 'create') return print(await createAdr(root, rest.join(' ')));
  if (cmd === 'worktree' && sub === 'create') return print(await createWorktree(root, rest[0], rest[1], rest.slice(2).join(' ')));
  if (cmd === 'work-item' && sub === 'create') return print(await createWorkItem(root, rest.join(' '), workItemOptions(args)));
  if (cmd === 'work-item' && sub === 'decompose') return print(await decomposeWorkItem(root, rest.join(' '), workItemOptions(args)));
  if (cmd === 'change-request' && sub === 'create') return print(await createChangeRequest(root, args.provider ?? 'local', args));
  return undefined;
}

async function generateCi(root, provider) {
  const file = renderCi(provider);
  await writeText(`${root}/${file.path}`, file.content);
  return print(file);
}

// Full doctor in every edition (ADR 0008 §2): five-level maturity, local
// history (--save) and update check.
async function doctor(root, args = {}) {
  const detected = await detectProject(root);
  if (!detected.hasNano) return print({ node: process.version, project: detected, suggestions: ['Run: nanoctl init --yes'] });
  if (args.detail === 'concise') return print(await doctorFlow(root, { checkUpdate: Boolean(args['check-update']), detail: 'concise' }));
  const score = await doctorFlow(root, { checkUpdate: Boolean(args['check-update']), detail: 'full' });
  const notice = renderUpdateNotice(score.update);
  if (notice) console.log(notice);
  if (args.save) {
    const onboarding = await onboardingScore(root);
    await appendHistory(root, { score: score.score, level: score.level, onboarding: onboarding.score });
  }
  return print({ node: process.version, project: detected, maturity: `${score.level}/5 — ${score.levelName}`, score: `${score.score}/100`, passed: `${score.passed}/${score.total}`, saved: Boolean(args.save), missing: score.missing, advisories: score.advisories, checks: score.checks, next: score.next });
}

function help(root = process.cwd(), cmd = undefined) {
  const edition = detectEdition(root);
  console.log(cmd ? renderCommandHelp(cmd, edition) : renderHelp(edition));
  return true;
}
