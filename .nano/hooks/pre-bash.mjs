#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
let command = '';
try {
  command = JSON.parse(readFileSync(0, 'utf8'))?.tool_input?.command ?? '';
} catch {
  process.exit(0);
}
if (!/\bgit\b[^|;&]*\bcommit\b/.test(command)) process.exit(0);
let branch = '';
try {
  branch = execSync('git rev-parse --abbrev-ref HEAD', {
    stdio: ['ignore', 'pipe', 'ignore']
  }).toString().trim();
} catch {
  process.exit(0);
}
if (branch === 'main' || branch === 'master') {
  console.error(`nano: commit direto em ${branch} bloqueado. Crie uma branch: nanoctl worktree create feat <id> "<título>".`);
  process.exit(2);
}
