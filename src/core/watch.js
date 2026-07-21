import path from 'node:path';
import { watch as fsWatch } from 'node:fs';
import { spawn } from 'node:child_process';
import { runCheck } from './checks.js';
import { readText, writeText, exists } from './fs.js';

const STATUS_FILE = (root) => path.join(root, '.nano', 'watch-status.json');
const STALE_MS = 120000;

const IGNORED = new Set(['.git', 'node_modules', 'dist', '.worktrees']);

function shouldIgnore(name) {
  return IGNORED.has(name) || name === 'receipts' || name === 'watch-status.json';
}

async function runGates(root, onEvent) {
  const result = await runCheck(root, { skipProjectCommands: true });
  const failed = result.checks.filter((c) => c.status === 'failed').map((c) => c.name);
  const event = { at: new Date().toISOString(), status: result.status, failed, pid: process.pid };
  await writeText(STATUS_FILE(root), JSON.stringify(event, null, 2)).catch(() => {});
  onEvent(event);
  return result.status;
}

export async function watchStatus(root) {
  if (!(await exists(STATUS_FILE(root)))) return { running: false, hint: 'inicie com: nanoctl watch --daemon' };
  const status = JSON.parse(await readText(STATUS_FILE(root)));
  const stale = Date.now() - Date.parse(status.at) > STALE_MS;
  return { running: !stale, stale, ...status };
}

function debounce(fn, ms) {
  let timer = null;
  return () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

export async function watch(root, onEvent, options = {}) {
  // O primeiro gate termina antes de o watcher ser aberto. Isso evita que a
  // própria preparação/validação inicial seja interpretada como edição nova.
  await runGates(root, onEvent);
  const trigger = debounce(() => runGates(root, onEvent).catch((e) => onEvent({ error: e.message })), options.debounceMs ?? 300);
  const watcher = fsWatch(root, { recursive: true }, (_event, filename) => {
    if (filename && !filename.split(path.sep).some(shouldIgnore)) trigger();
  });
  return watcher;
}

export function startDaemon(root) {
  const child = spawn(process.execPath, [process.argv[1], 'watch'], { cwd: root, detached: true, stdio: 'ignore' });
  child.unref();
  return { pid: child.pid, note: 'daemon em background rodando gates ao salvar' };
}
