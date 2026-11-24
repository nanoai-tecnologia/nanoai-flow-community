import { listCommands } from './commands.js';
import { runCommandSpec, runCommand } from './runner.js';
import { readQuality } from './policy.js';
import { affectedPlan } from './affected.js';
import { progress } from './progress.js';

// Wires `check --affected` into the check without a second code path: the
// affected run is stored in the per-invocation memo (spec 004) under `test`
// and `coverage`, so the composed `check`, the coverage gate and `accept`
// reuse that one execution. How to run a subset belongs to the project: the
// `test` command declares `affected_command` with a `{tests}` placeholder.

const quote = (file) => (/\s/.test(file) ? `"${file}"` : file);

function subsetRun(root, test, tests) {
  if (!tests.length) return Promise.resolve({ command: test.affected_command, ok: true, code: 0, stdout: 'nenhum teste alcança o diff', stderr: '' });
  return runCommandSpec(root, 'test', { ...test, command: test.affected_command.replace('{tests}', tests.map(quote).join(' ')) });
}

/** Plans the affected run and primes `run.memo`. Returns the receipt's `affected`. */
export async function prepareAffected(root, run, quality) {
  const rule = quality?.rules?.affected && typeof quality.rules.affected === 'object' ? quality.rules.affected : {};
  let plan = await affectedPlan(root, { base: run.base, fullOn: rule.full_on, ignore: rule.ignore });
  const test = (await listCommands(root)).test;
  if (plan.mode === 'affected' && typeof test?.affected_command !== 'string') plan = { mode: 'full', tests: [], fallbackReason: 'catálogo sem affected_command no comando test' };
  progress(plan.mode === 'affected' ? `modo: afetados (${plan.tests.length} de ${plan.totalTests} testes)` : `modo: completo (motivo: ${plan.fallbackReason})`);
  if (plan.mode === 'affected') {
    run.memo ??= new Map();
    const pending = subsetRun(root, test, plan.tests);
    for (const name of ['test', 'coverage']) run.memo.set(name, pending);
  }
  return { mode: plan.mode, tests: plan.tests, fallbackReason: plan.fallbackReason ?? null };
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
  const affected = await prepareAffected(root, run, await readQuality(root));
  const { reused, ...result } = await runCommand(root, name, { memo: run.memo });
  return { ...result, affected };
}
