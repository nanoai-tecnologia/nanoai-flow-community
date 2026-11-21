#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
let active = false;
try {
  if (!process.stdin.isTTY) active = JSON.parse(readFileSync(0, 'utf8'))?.stop_hook_active === true;
} catch {
  active = false;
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
