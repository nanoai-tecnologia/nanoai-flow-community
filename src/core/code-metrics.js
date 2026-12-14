// Deterministic, zero-dependency source metrics shared by the new-code quality
// gates (QG-01 complexidade/reliability, QG-03 duplicação/reuso, QG-06
// manutenibilidade). No language parser, no LLM: regex over code with string and
// comment literals masked (the same cut the size gates use), so a branch token
// inside a string is never counted. All inputs are plain text or the added lines
// of a diff; the gates on top decide policy.

// Branch tokens across the supported languages. `else if` counts once (the `if`).
const DECISION = /&&|\|\||\?\?|\bif\b|\belif\b|\belsif\b|\bfor\b|\bforeach\b|\bwhile\b|\bcase\b|\bwhen\b|\bcatch\b|\bexcept\b|\brescue\b/g;

// Masks string/template/char literals and line comments on a single line, so the
// braces and branch tokens left belong to code, not to text (block comments are
// stripped by maskedLines before the split).
export function stripLiterals(line) {
  return String(line)
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/(^|[^\\:])\/\/.*$/, '$1');
}

// Block comments span lines, so strip them before the per-line literal mask.
export function maskedLines(text) {
  return String(text).replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map(stripLiterals);
}

// Masks a list of already-split lines (e.g. the added lines of a diff).
export function maskLines(lines) {
  return lines.map(stripLiterals);
}

// Number of decision points (branches) in the masked lines.
export function decisionCount(masked) {
  return masked.reduce((sum, line) => sum + (line.match(DECISION)?.length ?? 0), 0);
}

// Cyclomatic-style complexity of a snippet: 1 + decision points.
export function complexity(text) {
  return 1 + decisionCount(maskedLines(text));
}

// Reliability smells with no honest use in new code; each is matched on one
// masked line so a token in a string never trips it.
export const RELIABILITY_PATTERNS = [
  { rule: 'empty-catch', regex: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, hint: 'catch vazio engole o erro — trate ou relance' },
  { rule: 'dynamic-eval', regex: /\beval\s*\(|new\s+Function\s*\(/, hint: 'eval/new Function: execução dinâmica — remova' },
  { rule: 'swallowed-reject', regex: /\.catch\s*\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/, hint: 'rejeição de promise ignorada — trate o erro' },
  { rule: 'bare-except', regex: /^\s*except\s*:/, hint: 'except nu em Python — capture a exceção específica' }
];

// Reliability findings over added lines ([{ line, text }]); masked per line.
export function reliabilityFindings(added) {
  const out = [];
  for (const { line, text } of added) {
    const masked = stripLiterals(String(text));
    for (const pattern of RELIABILITY_PATTERNS) {
      if (pattern.regex.test(masked)) out.push({ rule: pattern.rule, line, hint: pattern.hint });
    }
  }
  return out;
}
