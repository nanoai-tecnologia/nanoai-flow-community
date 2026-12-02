#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
let payload = {};
try {
  payload = JSON.parse(readFileSync(0, 'utf8')) ?? {};
} catch {
  process.exit(0);
}
const command = payload?.tool_input?.command ?? '';
if (!/\bgit\b[^|;&]*\bcommit\b/.test(command)) process.exit(0);
// Resolve the branch in the directory where the command runs (the worktree),
// not the hook process cwd (the main checkout): otherwise a commit from a
// worktree reads main and becomes a false positive.
const cd = command.match(/^\s*cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s*(?:&&|;)/);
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
  console.error(`nano: commit direto em ${branch} bloqueado. Crie uma branch: nanoctl worktree create feat <id> "<título>".`);
  process.exit(2);
}
