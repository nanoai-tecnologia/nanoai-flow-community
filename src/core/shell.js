import { spawn, execFile } from 'node:child_process';

// Shell execution of catalogued commands: spawn with transient retries, the
// load-aware deadline (deadline.js) and the process-tree kill on timeout.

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

function childrenByParent(text) {
  const children = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.trim().match(/^(\d+)\s+(\d+)$/);
    if (!match) continue;
    const ppid = Number(match[2]);
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(Number(match[1]));
  }
  return children;
}

// `ps -A -o pid=,ppid=` rows → every descendant of `rootPid`, parents first.
export function descendantsOf(rootPid, text) {
  const children = childrenByParent(text);
  const found = [];
  const queue = [rootPid];
  while (queue.length) {
    for (const pid of children.get(queue.shift()) ?? []) {
      found.push(pid);
      queue.push(pid);
    }
  }
  return found;
}

const execQuiet = (file, args) => new Promise((resolve) => {
  execFile(file, args, { windowsHide: true, timeout: 10000 }, (error, stdout) => resolve(error ? null : stdout));
});

// `child.kill` only reaches the shell: the suite it started (and the suite's
// own workers) kept running, kept the stdout pipe open — so `close` came only
// when they finished, long after the timeout — and kept loading the machine.
// The whole tree goes: `taskkill /T` on Windows, the `ps` descendants elsewhere.
export async function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    if (await execQuiet('taskkill', ['/PID', String(child.pid), '/T', '/F']) !== null) return;
  } else {
    const listing = await execQuiet('ps', ['-A', '-o', 'pid=,ppid=']);
    for (const pid of listing ? descendantsOf(child.pid, listing).reverse() : []) {
      try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
    }
  }
  child.kill('SIGTERM');
}

function stretchReport(deadline) {
  if (!deadline?.extensions?.length) return {};
  const extendedS = deadline.extensions.reduce((sum, item) => sum + item.extraS, 0);
  return { timeoutExtendedS: Math.round(extendedS * 10) / 10, timeoutExtensions: deadline.extensions.length };
}

// Arms the deadline on `child`. At each expiry `deadline.next` answers how much
// longer a loaded machine earns; 0 marks the run as timed out and kills the tree.
function watchDeadline(child, deadline, state) {
  const startedAt = Date.now();
  const arm = (ms) => {
    state.timer = setTimeout(async () => {
      const extraMs = await deadline.next(Date.now() - startedAt).catch(() => 0);
      if (state.finished) return;
      if (extraMs > 0) return arm(extraMs);
      state.timedOut = true;
      await killTree(child);
    }, ms);
  };
  arm(deadline.firstMs);
}

// `deadline` (null = no limit): `{ firstMs, next(elapsedMs) }` (deadline.js).
async function runShellOnce(command, cwd, deadline, extraEnv) {
  const child = await spawnWithRetry(command, cwd, extraEnv);
  const state = { stdout: '', stderr: '', timedOut: false, finished: false, timer: null };
  if (deadline) watchDeadline(child, deadline, state);
  child.stdout.on('data', (chunk) => { state.stdout += chunk; });
  child.stderr.on('data', (chunk) => { state.stderr += chunk; });
  return new Promise((resolve) => {
    const done = (code, signal, extraError = '') => {
      state.finished = true;
      clearTimeout(state.timer);
      const { stdout, stderr, timedOut } = state;
      resolve({ command, code, signal, timedOut, stdout, stderr: `${stderr}${extraError}`, ok: code === 0 && !timedOut, ...stretchReport(deadline) });
    };
    child.on('error', (error) => done(null, null, error.message));
    child.on('close', (code, signal) => done(code, signal));
  });
}

export async function runShell(command, cwd, deadline, extraEnv = {}) {
  let result;
  for (let attempt = 0; attempt < MAX_COMMAND_ATTEMPTS; attempt += 1) {
    result = await runShellOnce(command, cwd, deadline, extraEnv);
    const transient = TRANSIENT_CHILD_OUTPUT.test(`${result.stdout}\n${result.stderr}`);
    const emptyFailure = !result.ok && !result.timedOut && !result.stdout.trim() && !result.stderr.trim();
    // A timeout is never transient: retrying multiplies the wait (a suite that
    // prints "access is denied" in its own tests would run 3× the timeout).
    if (result.ok || result.timedOut || (!transient && !emptyFailure) || attempt + 1 === MAX_COMMAND_ATTEMPTS) return result;
    await pause(100 * (attempt + 1));
  }
  return result;
}
