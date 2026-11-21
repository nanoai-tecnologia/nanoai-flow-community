import { spawn } from 'node:child_process';
import { listCommands, flattenCommand, assertRunnable } from './commands.js';
import { stepStart, stepEnd, progress } from './progress.js';
import { takeSlot } from './heavy.js';
import { recordRun, memoryWatch } from './runs.js';

const TRANSIENT_SPAWN = new Set(['EACCES', 'EBUSY', 'EPERM']);
const TRANSIENT_CHILD_OUTPUT = /\bspawn (?:EACCES|EBUSY|EPERM)\b|access is denied|permission denied|acesso negado\.?/i;
const MAX_COMMAND_ATTEMPTS = 3;
const LOCAL_GIT_ENV = new Set([
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE', 'GIT_NO_REPLACE_OBJECTS', 'GIT_REPLACE_REF_BASE', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_COMMON_DIR'
]);
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function sanitizedCommandEnvironment(environment = process.env) {
  return Object.fromEntries(Object.entries(environment).filter(([name]) => !LOCAL_GIT_ENV.has(name.toUpperCase())));
}

async function spawnWithRetry(command, cwd, extraEnv = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return spawn(command, { cwd, shell: true, env: sanitizedCommandEnvironment({ ...process.env, ...extraEnv }) });
    } catch (error) {
      if (!TRANSIENT_SPAWN.has(error.code) || attempt === 2) throw error;
      await pause(50 * (attempt + 1));
    }
  }
  throw new Error('spawn retry esgotado');
}

async function runShellOnce(command, cwd, timeoutSeconds, extraEnv) {
  const child = await spawnWithRetry(command, cwd, extraEnv);
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = timeoutSeconds ? setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutSeconds * 1000) : null;
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => resolve({ command, code: null, signal: null, timedOut, stdout, stderr: `${stderr}${error.message}`, ok: false }));
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer);
      resolve({ command, code, signal, timedOut, stdout, stderr, ok: code === 0 && !timedOut });
    });
  });
}

async function runShell(command, cwd, timeoutSeconds, extraEnv = {}) {
  let result;
  for (let attempt = 0; attempt < MAX_COMMAND_ATTEMPTS; attempt += 1) {
    result = await runShellOnce(command, cwd, timeoutSeconds, extraEnv);
    const transient = TRANSIENT_CHILD_OUTPUT.test(`${result.stdout}\n${result.stderr}`);
    const emptyFailure = !result.ok && !result.timedOut && !result.stdout.trim() && !result.stderr.trim();
    // A timeout is never transient: retrying multiplies the wait (a suite that
    // prints "access is denied" in its own tests would run 3× the timeout).
    if (result.ok || result.timedOut || (!transient && !emptyFailure) || attempt + 1 === MAX_COMMAND_ATTEMPTS) return result;
    await pause(100 * (attempt + 1));
  }
  return result;
}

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
  return runCatalogued(root, name, command);
}

// Every real execution lands in `.nano/cache/runs.jsonl` (duration, exit code,
// free memory before/after and the peak it ate) — the cost `capacity` reports.
async function runMeasured(root, name, command, timeoutSeconds, extraEnv, slotted) {
  const startedAt = Date.now();
  const stopWatch = memoryWatch();
  const result = await runShell(command.command, root, timeoutSeconds, extraEnv);
  const memory = stopWatch();
  await recordRun(root, { at: new Date(startedAt).toISOString(), command: name, ms: Date.now() - startedAt, code: result.code, ...memory, heavy: Boolean(command.heavy), slotted });
  return result;
}

// `heavy: true` takes a slot of the cross-session semaphore first (spec 006).
// Reused results never get here (the memo answers before), so they take no slot.
// Exported as runCommandSpec for `check --affected`, which runs the `test`
// entry with its `affected_command` instead of its `command`.
async function runCatalogued(root, name, command) {
  const timeoutSeconds = command.timeout_seconds ?? 300;
  if (!command.heavy) return runMeasured(root, name, command, timeoutSeconds, {}, false);
  const slot = await takeSlot(root, name, command, timeoutSeconds);
  if (slot.expired) return slot.expired;
  try {
    return { ...(await runMeasured(root, name, command, timeoutSeconds, slot.env, Boolean(slot.env.NANO_SLOT_HELD))), ...slot.report };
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
