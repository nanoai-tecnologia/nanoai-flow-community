import { listCommands, flattenCommand, assertRunnable } from './commands.js';
import { stepStart, stepEnd, progress } from './progress.js';
import { takeSlot, SLOT_ENV } from './heavy.js';
import { recordRun, memoryWatch } from './runs.js';
import { runShell } from './shell.js';
import { readProject } from './config.js';
import { resourcesConfig } from './capacity.js';
import { loadAwareDeadline, machineProbe, stretchPolicy } from './deadline.js';
import { withResultCache } from './check-cache.js';

export { sanitizedCommandEnvironment, runShell, killTree, descendantsOf } from './shell.js';

export { runCatalogued as runCommandSpec };

// `memo` (Map name → promise) dedupes executions within ONE invocation: the
// coverage/audit/e2e gates and concurrent children that resolve to the same
// command reuse the result (failures included) instead of running the suite
// again. Storing the promise (not the result) also covers the concurrent case.
// Without a memo every call executes — the historical behavior.
export async function runCommand(root, name, options = {}) {
  const { memo } = options;
  if (memo?.has(name)) return { ...(await memo.get(name)), reused: true };
  const pending = executeCommand(root, name, options);
  memo?.set(name, pending);
  return pending;
}

async function executeCommand(root, name, options) {
  const commands = await listCommands(root);
  const command = commands[name];
  if (!command) throw new Error(`Unknown command: ${name}`);
  if (command.composed_of) return runComposed(root, name, options);
  assertRunnable(command);
  // Spec 007, B1: a green result for the same content answers from the cache.
  return withResultCache(root, name, command, { memo: options.memo }, () => runCatalogued(root, name, command));
}

// Every real execution lands in `.nano/cache/runs.jsonl` (duration, exit code,
// free memory before/after and the peak it ate) — the cost `capacity` reports.
async function runMeasured(root, name, command, deadline, extraEnv, slotted) {
  const startedAt = Date.now();
  const stopWatch = memoryWatch();
  const result = await runShell(command.command, root, deadline, extraEnv);
  const memory = stopWatch();
  const extended = result.timeoutExtendedS ? { extendedS: result.timeoutExtendedS } : {};
  await recordRun(root, { at: new Date(startedAt).toISOString(), command: name, ms: Date.now() - startedAt, code: result.code, ...memory, heavy: Boolean(command.heavy), slotted, ...extended });
  return result;
}

function announced(name, deadline) {
  return {
    ...deadline,
    async next(elapsedMs) {
      const extraMs = await deadline.next(elapsedMs);
      const last = deadline.extensions.at(-1);
      if (extraMs > 0 && last) progress(`⧗ ${name}: máquina carregada (${last.reasons.join(', ')}); prazo +${last.extraS} s, teto ${Math.round(deadline.maxMs / 1000)} s`);
      return extraMs;
    }
  };
}

// `timeout_seconds` is the base deadline; a loaded machine stretches it up to
// `resources.timeout_stretch_max` × (deadline.js). The run's own slot and the
// one an ancestor holds (NANO_SLOT_HELD) never count as another session's.
function deadlineFor(name, timeoutSeconds, config, slotId) {
  if (!timeoutSeconds) return null;
  const ownSlots = [process.env[SLOT_ENV], slotId].filter(Boolean);
  return announced(name, loadAwareDeadline(timeoutSeconds, config, machineProbe(config, ownSlots)));
}

// `heavy: true` takes a slot of the cross-session semaphore first (spec 006).
// Reused results never get here (the memo answers before), so they take no slot.
// The slot lives as long as the stretched deadline can: expiring earlier would
// hand it to another session while this run is still going.
// Exported as runCommandSpec for `check --affected`, which runs the `test`
// entry with its `affected_command` instead of its `command`.
async function runCatalogued(root, name, command) {
  const timeoutSeconds = command.timeout_seconds ?? 300;
  const config = resourcesConfig(await readProject(root).catch(() => null));
  if (!command.heavy) return runMeasured(root, name, command, deadlineFor(name, timeoutSeconds, config, null), {}, false);
  const slot = await takeSlot(root, name, command, timeoutSeconds * stretchPolicy(config).stretchMax);
  if (slot.expired) return slot.expired;
  try {
    return { ...(await runMeasured(root, name, command, deadlineFor(name, timeoutSeconds, config, slot.env[SLOT_ENV]), slot.env, Boolean(slot.env.NANO_SLOT_HELD))), ...slot.report };
  } finally {
    await slot.release();
  }
}

// A reuse is not timed: the step did not run again, it only shows as reused.
function trackStart(child, options) {
  if (!options.memo?.has(child)) return stepStart(child);
  progress(`↺ ${child} (reaproveitado)`);
  return null;
}

async function runChildTracked(root, child, options) {
  const startedAt = trackStart(child, options);
  const finish = (ok) => { if (startedAt !== null) stepEnd(child, ok, startedAt); };
  try {
    const result = { name: child, ...(await runCommand(root, child, options)) };
    finish(result.ok);
    return result;
  } catch (error) {
    finish(false);
    return { name: child, ok: false, code: 1, error: error.message };
  }
}

// Path of every failed step; a composed child opens up as `parent > grandchild`.
function failedSteps(results) {
  return results.filter((item) => !item.ok).flatMap((item) => (
    item.failed?.length ? item.failed.map((inner) => `${item.name} > ${inner}`) : [item.name]
  ));
}

function aggregate(name, results) {
  return { name, ok: results.every((item) => item.ok), results, failed: failedSteps(results) };
}

// `parallel: true` runs the DIRECT children concurrently and reports ALL
// failures. A composed child (without the flag) runs its grandchildren serially
// — it isolates chains with an artifact dependency (e.g. a coverage step writes
// the report a diff-coverage step reads). Concurrent children must not share
// mutable resources (database, port, output directory): keep those serial, in a
// composed child of their own.
async function runParallel(root, name, children, options) {
  return aggregate(name, await Promise.all(children.map((child) => runChildTracked(root, child, options))));
}

export async function runComposed(root, name, options = {}) {
  const commands = await listCommands(root);
  const command = commands[name];
  if (command?.parallel && Array.isArray(command.composed_of)) return runParallel(root, name, command.composed_of, options);
  // Without the flag: the historical serial run (flatten + stop at the first
  // failure), now with per-step progress.
  const results = [];
  for (const child of flattenCommand(commands, name)) {
    const result = await runChildTracked(root, child, options);
    results.push(result);
    if (!result.ok) break;
  }
  return aggregate(name, results);
}
