// Hooks nativos de hosts de código emitidos pelo Kernel.
// Stop bloqueia conclusão quando o check determinístico falha.
// PreToolUse bloqueia commit direto em main/master.
// Exit 2 é aceito pelos protocolos de hooks de Claude Code e Codex.

const STOP_GATE = `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
const cli = process.env.NANO_CLI ?? 'nanoctl';
const result = spawnSync(\`${'${cli}'} check --skip-project-commands\`, {
  shell: true,
  stdio: ['ignore', 'ignore', 'ignore']
});
if (result.status !== 0) {
  console.error('nano: check vermelho — tarefa não está concluída. Rode o check, corrija e gere o receipt.');
  process.exit(2);
}
`;

const PRE_BASH = `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
let command = '';
try {
  command = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.command ?? '';
} catch {
  process.exit(0);
}
if (!/\\bgit\\b[^|;&]*\\bcommit\\b/.test(command)) process.exit(0);
let branch = '';
try {
  branch = execSync('git rev-parse --abbrev-ref HEAD', {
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
    { file: '.nano/hooks/pre-bash.mjs', content: PRE_BASH }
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
