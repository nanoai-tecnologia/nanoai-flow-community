// Pre-execution guardrail for Bash tool calls (umbrella ADR 0012). The emitted
// PreToolUse hook used to block only a commit on main; a raw destructive command
// (rm -rf, curl | sh, mkfs, fork bomb) reached the shell and was caught only
// later, at the Stop-gate — after the damage. This classifies the command string
// before it runs. Pure (no I/O) so it is unit-tested here and inlined verbatim
// into the self-contained hook (src/core/cc-hooks.js), which runs in the
// consumer project where the engine source is absent.
//
// Edition SHARED_CORE / offering COMMUNITY: anti-bypass is a free, never-weakened
// guardrail. Organizational command rules (block terraform apply in prod, etc.)
// are additive overlay content (Enterprise), not part of this base set.
//
// Known limits (shared with the state of the art): shell indirection (eval,
// base64 -d | sh, python -c) evades string matching; this does not cover
// subagents or non-Bash tools. It is a speed bump against accidents and the
// obvious destructive call, not an OS sandbox.

export const ALLOW_MARKER = 'nano:' + 'allow-destructive';

// Each rule: name (stable id), re (single regex, inlinable), message (pt-BR,
// shown to the agent/human), ask (true = needs a human, not a hard refusal).
export const DENY_RULES = [
  { name: 'rm-rf', re: /\brm\b(?=(?:\s+\S+)*\s+-\S*r)(?=(?:\s+\S+)*\s+-\S*f)/i, message: 'remoção recursiva forçada (rm -rf)' },
  { name: 'curl-pipe-sh', re: /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash)\b/i, message: 'download canalizado direto para shell (curl | sh)' },
  { name: 'mkfs', re: /\bmkfs(?:\.\w+)?\b/i, message: 'formatação de sistema de arquivos (mkfs)' },
  { name: 'dd-disk', re: /\bdd\b[^|]*\bof=\/dev\/(?:sd|nvme|hd|disk|vd)/i, message: 'escrita bruta em disco (dd of=/dev/...)' },
  { name: 'disk-write', re: />\s*\/dev\/(?:sd|nvme|hd|disk|vd)/i, message: 'redirecionamento para dispositivo de bloco (> /dev/...)' },
  { name: 'fork-bomb', re: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, message: 'fork bomb' },
  { name: 'chmod-777', re: /\bchmod\s+(?:-\S+\s+)*(?:0?777|a=rwx|a\+rwx|ugo\+rwx)\b/i, message: 'permissão aberta a todos (chmod 777)' },
  { name: 'git-force-push', re: /\bgit\s+push\b[^|;&]*?(?:--force(?!-with-lease)\b|(?:\s|^)-f\b)/i, message: 'git push --force (use --force-with-lease ou rode manualmente)', ask: true },
  { name: 'git-reset-hard', re: /\bgit\s+reset\b[^|;&]*--hard\b/i, message: 'git reset --hard descarta trabalho (rode manualmente)', ask: true },
  { name: 'git-clean', re: /\bgit\s+clean\b[^|;&]*\s-\S*f/i, message: 'git clean -f apaga arquivos não rastreados (rode manualmente)', ask: true }
];

/**
 * Classify a Bash command string before execution.
 * @param {string} command
 * @returns {{decision:'allow'}|{decision:'block', rule:string, message:string, ask:boolean}}
 */
export function classifyBashCommand(command) {
  if (!command || typeof command !== 'string') return { decision: 'allow' };
  if (command.includes(ALLOW_MARKER)) return { decision: 'allow' };
  for (const rule of DENY_RULES) {
    if (rule.re.test(command)) {
      return { decision: 'block', rule: rule.name, message: rule.message, ask: rule.ask === true };
    }
  }
  return { decision: 'allow' };
}
