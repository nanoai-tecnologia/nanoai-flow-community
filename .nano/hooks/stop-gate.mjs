#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
let input = null;
try {
  if (!process.stdin.isTTY) input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  input = null;
}
const active = input?.stop_hook_active === true;
const transcript = typeof input?.transcript_path === 'string' ? JSON.stringify({ path: input.transcript_path }) : '';
const pointer = '.nano/state/transcript.json';
try {
  if (transcript && existsSync('.nano') && (!existsSync(pointer) || readFileSync(pointer, 'utf8') !== transcript)) {
    mkdirSync(dirname(pointer), { recursive: true });
    writeFileSync(pointer, transcript);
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
