// Native coding-host hooks emitted by the kernel.
// Stop blocks completion when the deterministic check fails.
// PreToolUse classifies the Bash command before it runs: a destructive command
// (rm -rf, curl | sh, mkfs, fork bomb, git --force/reset --hard/clean -f) is
// blocked, and a direct commit on main/master is blocked. The destructive
// patterns come from one source — ./bash-gate.js — inlined into the emitted,
// self-contained hook (umbrella ADR 0012).
// Exit 2 is accepted by the Claude Code and Codex hook protocols.
// Stop with stop_hook_active=true has already blocked once: release it so the
// host does not loop when the red check depends on a human decision. Empty or
// invalid stdin counts as inactive and keeps the block.
// Stop also records the host's `transcript_path` and `session_id` in
// TRANSCRIPT_POINTER, under the project root (CLAUDE_PROJECT_DIR, else the git
// top level, else the cwd), so the receipt reads usage (adapter
// transcript-jsonl) without --usage-from. One tiny file, rewritten only when
// path or session change; any error is ignored. transcript-pointer.js
// validates it before reading.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { TRANSCRIPT_POINTER } from './transcript-pointer.js';

import { DENY_RULES, ALLOW_MARKER } from './bash-gate.js';

// The runtime loader of signed org command packages (GRD-03 mechanism) ships
// verbatim as the pre-bash hook's sibling, so the self-contained hook gains org
// policies without depending on src/. One source of truth; the no-drift test
// pins the emitted file to it.
const ORG_COMMANDS_SOURCE = fileURLToPath(new URL('./org-commands.js', import.meta.url));
function orgCommandsModule() {
  return readFileSync(ORG_COMMANDS_SOURCE, 'utf8');
}

const STOP_GATE = `#!/usr/bin/env node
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
  const pointer = join(root, '${TRANSCRIPT_POINTER}');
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
  if (bin) return { command: bin, args: CHECK_ARGS, opts: { shell: /\\.(cmd|bat)$/i.test(bin) } };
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
`;

// Inline the deny patterns from the single source (bash-gate.js) into the
// self-contained hook, which runs in the consumer project with no kernel source.
function serializeDenyRules(rules) {
  const items = rules.map((rule) => `  { name: ${JSON.stringify(rule.name)}, re: ${rule.re.toString()}, message: ${JSON.stringify(rule.message)}${rule.ask ? ', ask: true' : ''} }`);
  return `[\n${items.join(',\n')}\n]`;
}

const PRE_BASH = `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { resolveBashGate, findProjectRoot } from './org-commands.mjs';
const ALLOW_MARKER = ${JSON.stringify(ALLOW_MARKER)};
const DENY_RULES = ${serializeDenyRules(DENY_RULES)};
let payload = {};
try {
  payload = JSON.parse(readFileSync(0, 'utf8')) ?? {};
} catch {
  process.exit(0);
}
const command = payload?.tool_input?.command ?? '';
if (command && !command.includes(ALLOW_MARKER)) {
  // Base deny rules plus any signed org command package (GRD-03). On a
  // verification failure under require_signed_policies the gate is fail-closed.
  // A loader fault never disables the base rules (blast radius zero).
  let gate = { rules: DENY_RULES, blocked: null };
  try {
    gate = resolveBashGate(DENY_RULES, findProjectRoot(payload.cwd || process.cwd()));
  } catch {
    gate = { rules: DENY_RULES, blocked: null };
  }
  if (gate.blocked) {
    console.error(\`nano: comando bloqueado (org-policy): política de comandos da organização não verificada (\${gate.blocked.file}: \${gate.blocked.reason}) — fail-closed sob require_signed_policies. Assine a policy ou desligue a flag. Escape: \${ALLOW_MARKER}.\`);
    process.exit(2);
  }
  for (const rule of gate.rules) {
    if (rule.re.test(command)) {
      console.error(\`nano: comando bloqueado (\${rule.name}): \${rule.message}.\${rule.ask ? ' Requer execução humana — rode manualmente se for intencional.' : ''} Escape: \${ALLOW_MARKER}.\`);
      process.exit(2);
    }
  }
}
if (!/\\bgit\\b[^|;&]*\\bcommit\\b/.test(command)) process.exit(0);
// Resolve the branch in the directory where the command runs (the worktree),
// not the hook process cwd (the main checkout): otherwise a commit from a
// worktree reads main and becomes a false positive.
const cd = command.match(/^\\s*cd\\s+(?:"([^"]+)"|'([^']+)'|([^\\s;&|]+))\\s*(?:&&|;)/);
const cwd = (cd && (cd[1] || cd[2] || cd[3])) || payload.cwd || process.cwd();
let branch = '';
try {
  branch = execSync('git rev-parse --abbrev-ref HEAD', {
    cwd,
    stdio: ['ignore', 'pipe', 'ignore']
  }).toString().trim();
} catch {
  process.exit(0);
}
if (branch === 'main' || branch === 'master') {
  console.error(\`nano: commit direto em ${'${branch}'} bloqueado. Crie uma branch: nanoctl worktree create feat <id> "<título>".\`);
  process.exit(2);
}
`;

const SETTINGS = `${JSON.stringify({
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node .nano/hooks/pre-bash.mjs' }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'node .nano/hooks/stop-gate.mjs' }] }]
  }
}, null, 2)}\n`;

export function gateScriptTargets() {
  return [
    { file: '.nano/hooks/stop-gate.mjs', content: STOP_GATE },
    { file: '.nano/hooks/pre-bash.mjs', content: PRE_BASH },
    { file: '.nano/hooks/org-commands.mjs', content: orgCommandsModule() }
  ];
}

export function claudeHookTarget() {
  return { file: '.claude/settings.json', content: SETTINGS, createOnly: true };
}

export function codexHookTarget() {
  return { file: '.codex/hooks.json', content: SETTINGS, createOnly: true };
}

export function ccHookTargets() {
  return [claudeHookTarget(), ...gateScriptTargets()];
}
