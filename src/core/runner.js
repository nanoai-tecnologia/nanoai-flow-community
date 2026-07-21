import { spawn } from 'node:child_process';
import { listCommands, flattenCommand, assertRunnable } from './commands.js';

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

async function spawnWithRetry(command, cwd) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return spawn(command, { cwd, shell: true, env: sanitizedCommandEnvironment() });
    } catch (error) {
      if (!TRANSIENT_SPAWN.has(error.code) || attempt === 2) throw error;
      await pause(50 * (attempt + 1));
    }
  }
  throw new Error('spawn retry esgotado');
}

async function runShellOnce(command, cwd, timeoutSeconds) {
  const child = await spawnWithRetry(command, cwd);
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

async function runShell(command, cwd, timeoutSeconds) {
  let result;
  for (let attempt = 0; attempt < MAX_COMMAND_ATTEMPTS; attempt += 1) {
    result = await runShellOnce(command, cwd, timeoutSeconds);
    const transient = TRANSIENT_CHILD_OUTPUT.test(`${result.stdout}\n${result.stderr}`);
    const emptyFailure = !result.ok && !result.timedOut && !result.stdout.trim() && !result.stderr.trim();
    if (result.ok || (!transient && !emptyFailure) || attempt + 1 === MAX_COMMAND_ATTEMPTS) return result;
    await pause(100 * (attempt + 1));
  }
  return result;
}

export async function runCommand(root, name) {
  const commands = await listCommands(root);
  const command = commands[name];
  if (!command) throw new Error(`Unknown command: ${name}`);
  if (command.composed_of) return runComposed(root, name);
  assertRunnable(command);
  return runShell(command.command, root, command.timeout_seconds ?? 300);
}

export async function runComposed(root, name) {
  const commands = await listCommands(root);
  const names = flattenCommand(commands, name);
  const results = [];
  for (const child of names) {
    const result = await runCommand(root, child);
    results.push({ name: child, ...result });
    if (!result.ok) break;
  }
  return { name, ok: results.every((item) => item.ok), results };
}
