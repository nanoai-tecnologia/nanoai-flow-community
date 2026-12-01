import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { listCommands } from './commands.js';
import { runCommandSpec, runCommand } from './runner.js';
import { readQuality } from './policy.js';
import { affectedPlan } from './affected.js';
import { progress } from './progress.js';
import { withResultCache, flushResultCache, primeCacheMemo } from './check-cache.js';
import { treeState } from './tree-state.js';
import { walk } from './graph.js';
import { gitRun } from './git.js';

// Wires `check --affected` into the check without a second code path: the
// affected run is stored in the per-invocation memo (spec 004) under `test`
// and `coverage`, so the composed `check`, the coverage gate and `accept`
// reuse that one execution. How to run a subset belongs to the project: the
// `test` command declares `affected_command` with a `{tests}` placeholder.

const quote = (file) => (/\s/.test(file) ? `"${file}"` : file);
const sha = (value) => createHash('sha256').update(value).digest('hex');

async function fileHash(root, rel) {
  try { return sha(await fs.readFile(path.join(root, rel))); } catch { return 'missing'; }
}

// Spec 007, RF-B1-2: what the selected tests can reach. A file unchanged
// against the base is named by the base commit; of the changed ones, a graph
// file outside the tests' import closure cannot change their outcome, so only
// the closure and the files the graph does not know (documents, data) count.
export async function graphContent(root, plan) {
  const base = await gitRun(root, ['rev-parse', '--verify', `${plan.base}^{commit}`]);
  const closure = walk(plan.tests, plan.graph.deps);
  const files = plan.changedAll.filter((file) => closure.has(file) || !plan.graph.nodes[file]);
  const hashes = await Promise.all(files.map((file) => fileHash(root, file)));
  return sha(JSON.stringify([base.ok ? base.stdout.trim() : plan.base, plan.tests, files, hashes]));
}

async function subsetRun(root, test, plan, memo) {
  const { tests } = plan;
  if (!tests.length) return { command: test.affected_command, ok: true, code: 0, stdout: 'nenhum teste alcança o diff', stderr: '' };
  const command = { ...test, command: test.affected_command.replace('{tests}', tests.map(quote).join(' ')) };
  const ctx = { memo, scope: 'graph', content: await graphContent(root, plan) };
  return withResultCache(root, 'test', command, ctx, () => runCommandSpec(root, 'test', command));
}

/** Plans the affected run and primes `run.memo`. Returns the receipt's `affected`. */
export async function prepareAffected(root, run, quality) {
  const rule = quality?.rules?.affected && typeof quality.rules.affected === 'object' ? quality.rules.affected : {};
  let plan = await affectedPlan(root, { base: run.base, fullOn: rule.full_on, ignore: rule.ignore });
  const test = (await listCommands(root)).test;
  if (plan.mode === 'affected' && typeof test?.affected_command !== 'string') plan = { mode: 'full', tests: [], fallbackReason: 'catálogo sem affected_command no comando test' };
  progress(plan.mode === 'affected' ? `modo: afetados (${plan.tests.length} de ${plan.totalTests} testes${plan.symbol ? `; ${plan.symbol.narrowed.length} arquivo(s) por símbolo` : ''})` : `modo: completo (motivo: ${plan.fallbackReason})`);
  if (plan.mode === 'affected') {
    run.memo ??= new Map();
    const pending = subsetRun(root, test, plan, run.memo);
    for (const name of ['test', 'coverage']) run.memo.set(name, pending);
  }
  return { mode: plan.mode, tests: plan.tests, fallbackReason: plan.fallbackReason ?? null, ...(plan.symbol ? { symbol: plan.symbol } : {}) };
}

/**
 * One catalogued command, honoring `affected` (`nano_check { action: "command" }`,
 * `nanoctl commands run <name> --affected`). Before, `affected` was dropped on
 * this path and `test` ran the full suite. Same plan as `check --affected`: the
 * subset primes a fresh memo and the command reads it, so `test`, `coverage`
 * and a composed `check` all take the subset. The primed answer is this run's
 * own execution, not a reuse, so `reused` is not reported.
 */
export async function runCatalogCommand(root, name, options = {}) {
  if (!options.affected) return runCommand(root, name);
  const run = { base: options.base, memo: new Map() };
  primeCacheMemo(run.memo, treeState(root));
  const affected = await prepareAffected(root, run, await readQuality(root));
  const { reused, ...result } = await runCommand(root, name, { memo: run.memo });
  await flushResultCache(root, run.memo);
  return { ...result, affected };
}

// Spec 008 (cost wave): the agent's iterative check runs only the affected
// tests by default, so the red→green loop does not re-run the whole suite each
// time. An explicit `affected` wins; the proof check (receiptCheck), a CI
// round, a fresh-cache run and the fast check (no project commands) stay full,
// and there must be an issue in progress. `affected.iterative_default: false`
// in quality.yml turns it off. Full-run safety is unchanged: affectedPlan
// falls back to the full suite on a config/lockfile/policy change or a file
// outside the graph, and verification.js still rejects an affected receipt.
export async function iterativeAffected(root, args = {}, issue) {
  if (args.affected !== undefined) return Boolean(args.affected);
  if (!issue || args.skipProjectCommands || args.ciRound || args.freshCache) return false;
  const rule = (await readQuality(root))?.rules?.affected;
  return rule?.iterative_default ?? true;
}
