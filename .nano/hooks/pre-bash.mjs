#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { resolveBashGate, findProjectRoot } from './org-commands.mjs';
const ALLOW_MARKER = "nano:allow-destructive";
const DENY_RULES = [
  { name: "rm-rf", re: /\brm\b(?=(?:\s+\S+)*\s+-\S*r)(?=(?:\s+\S+)*\s+-\S*f)/i, message: "remoção recursiva forçada (rm -rf)" },
  { name: "curl-pipe-sh", re: /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash)\b/i, message: "download canalizado direto para shell (curl | sh)" },
  { name: "mkfs", re: /\bmkfs(?:\.\w+)?\b/i, message: "formatação de sistema de arquivos (mkfs)" },
  { name: "dd-disk", re: /\bdd\b[^|]*\bof=\/dev\/(?:sd|nvme|hd|disk|vd)/i, message: "escrita bruta em disco (dd of=/dev/...)" },
  { name: "disk-write", re: />\s*\/dev\/(?:sd|nvme|hd|disk|vd)/i, message: "redirecionamento para dispositivo de bloco (> /dev/...)" },
  { name: "fork-bomb", re: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, message: "fork bomb" },
  { name: "chmod-777", re: /\bchmod\s+(?:-\S+\s+)*(?:0?777|a=rwx|a\+rwx|ugo\+rwx)\b/i, message: "permissão aberta a todos (chmod 777)" },
  { name: "git-force-push", re: /\bgit\s+push\b[^|;&]*?(?:--force(?!-with-lease)\b|(?:\s|^)-f\b)/i, message: "git push --force (use --force-with-lease ou rode manualmente)", ask: true },
  { name: "git-reset-hard", re: /\bgit\s+reset\b[^|;&]*--hard\b/i, message: "git reset --hard descarta trabalho (rode manualmente)", ask: true },
  { name: "git-clean", re: /\bgit\s+clean\b[^|;&]*\s-\S*f/i, message: "git clean -f apaga arquivos não rastreados (rode manualmente)", ask: true }
];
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
    console.error(`nano: comando bloqueado (org-policy): política de comandos da organização não verificada (${gate.blocked.file}: ${gate.blocked.reason}) — fail-closed sob require_signed_policies. Assine a policy ou desligue a flag. Escape: ${ALLOW_MARKER}.`);
    process.exit(2);
  }
  for (const rule of gate.rules) {
    if (rule.re.test(command)) {
      console.error(`nano: comando bloqueado (${rule.name}): ${rule.message}.${rule.ask ? ' Requer execução humana — rode manualmente se for intencional.' : ''} Escape: ${ALLOW_MARKER}.`);
      process.exit(2);
    }
  }
}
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
