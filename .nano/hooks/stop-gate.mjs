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
// Resolve o binário nanoctl sem depender de instalação global (cloud/CI): NANO_CLI,
// depois o install local do projeto (node_modules/.bin, a partir da raiz do projeto),
// depois npx --no-install, e por fim o PATH. A disponibilidade é decidida por
// existência de arquivo ou probe barato (--version, que o nanoctl trata como help
// exit 0), nunca pelo exit do próprio check — assim um check vermelho jamais é
// confundido com "nanoctl ausente" e vice-versa. Fail-closed: se nenhum existir, o
// gate segue VERMELHO (nunca auto-verde), preservando o anti-bypass.
const CHECK_ARGS = ['check', '--skip-project-commands'];
const WIN = process.platform === 'win32';
function silent(command, args, opts) {
  return spawnSync(command, args, { stdio: ['ignore', 'ignore', 'ignore'], ...opts });
}
function available(command, probeArgs, opts) {
  const res = silent(command, [...probeArgs, '--version'], opts);
  return !res.error && res.status === 0;
}
function localBin(root) {
  const base = join(root, 'node_modules', '.bin');
  for (const name of WIN ? ['nanoctl.cmd', 'nanoctl.exe', 'nanoctl'] : ['nanoctl']) {
    const candidate = join(base, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
function resolveRunner() {
  const nanoCli = (process.env.NANO_CLI ?? '').trim();
  if (nanoCli) return { command: nanoCli + ' ' + CHECK_ARGS.join(' '), args: [], opts: { shell: true } };
  const root = projectRoot();
  const bin = localBin(root);
  if (bin) return { command: bin, args: CHECK_ARGS, opts: { shell: /\.(cmd|bat)$/i.test(bin) } };
  const npxOpts = { cwd: root, shell: WIN };
  if (available('npx', ['--no-install', 'nanoctl'], npxOpts)) {
    return { command: 'npx', args: ['--no-install', 'nanoctl', ...CHECK_ARGS], opts: npxOpts };
  }
  if (available('nanoctl', [], { shell: WIN })) return { command: 'nanoctl', args: CHECK_ARGS, opts: { shell: WIN } };
  return null;
}
const runner = resolveRunner();
if (!runner) {
  console.error('nano: nanoctl não encontrado (NANO_CLI, node_modules/.bin, npx --no-install, PATH) — gate VERMELHO (fail-closed). Instale @nanoai-tecnologia/nano-flow como devDependency (npm install) ou defina NANO_CLI.');
  process.exit(2);
}
const result = silent(runner.command, runner.args, runner.opts);
if (result.status !== 0) {
  console.error('nano: check vermelho — tarefa não está concluída. Rode o check, corrija e gere o receipt.');
  process.exit(2);
}
