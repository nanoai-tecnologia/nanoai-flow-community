#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
let input = null;
try {
  if (!process.stdin.isTTY) input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  input = null;
}
const active = input?.stop_hook_active === true;
const transcript = typeof input?.transcript_path === 'string' && typeof input?.session_id === 'string'
  ? { path: input.transcript_path, session: input.session_id } : null;
function projectRoot() {
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return top.status === 0 ? top.stdout.trim() : process.cwd();
}
function recorded(pointer) {
  try {
    return JSON.parse(readFileSync(pointer, 'utf8'));
  } catch {
    return null;
  }
}
try {
  const root = transcript ? projectRoot() : '';
  const pointer = join(root, '.nano/state/transcript.json');
  const old = root ? recorded(pointer) : null;
  if (root && existsSync(join(root, '.nano')) && (old?.path !== transcript.path || old?.session !== transcript.session)) {
    mkdirSync(dirname(pointer), { recursive: true });
    writeFileSync(pointer, JSON.stringify({ ...transcript, at: new Date().toISOString() }));
  }
} catch {
  // Usage is best effort: the gate never fails because of it.
}
if (active) {
  console.error('nano: Stop já bloqueado nesta parada (stop_hook_active) — liberando para não travar em loop. Se o check segue vermelho, a pendência precisa de decisão humana.');
  process.exit(0);
}
const cli = process.env.NANO_CLI ?? 'nanoctl';
const result = spawnSync(`${cli} check --skip-project-commands`, {
  shell: true,
  stdio: ['ignore', 'ignore', 'ignore']
});
if (result.status !== 0) {
  console.error('nano: check vermelho — tarefa não está concluída. Rode o check, corrija e gere o receipt.');
  process.exit(2);
}
