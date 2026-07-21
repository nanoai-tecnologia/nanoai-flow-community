#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
const cli = process.env.NANO_CLI ?? 'nanoctl';
const result = spawnSync(`${cli} check --skip-project-commands`, {
  shell: true,
  stdio: ['ignore', 'ignore', 'ignore']
});
if (result.status !== 0) {
  console.error('nano: check vermelho — tarefa não está concluída. Rode o check, corrija e gere o receipt.');
  process.exit(2);
}
