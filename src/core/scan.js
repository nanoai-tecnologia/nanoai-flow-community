import path from 'node:path';
import { readText } from './fs.js';
import { analyzableFiles } from './sources.js';
import { isCodeFile } from './policy.js';
import { BOOKKEEPING } from './tree-state.js';

const SECRET_PATTERNS = [
  { rule: 'aws-access-key', regex: new RegExp('AKIA' + '[0-9A-Z]{16}') },
  { rule: 'github-token', regex: new RegExp('ghp' + '_[A-Za-z0-9]{36}') },
  { rule: 'gitlab-token', regex: new RegExp('glpat' + '-[A-Za-z0-9_-]{20}') },
  { rule: 'slack-token', regex: new RegExp('xox' + '[baprs]-[A-Za-z0-9-]{10,}') },
  { rule: 'private-key', regex: new RegExp('-----BEGIN [A-Z ]*' + 'PRIVATE' + ' KEY-----') },
  { rule: 'generic-secret', regex: new RegExp('(api[_-]?key|secret|password)' + '["\']?\\s*[:=]\\s*["\'][A-Za-z0-9/+=_-]{16,}["\']', 'i') }
];

const DEBUG_PATTERNS = [
  { rule: 'debugger-statement', regex: new RegExp('^\\s*debug' + 'ger\\b') },
  { rule: 'console-debug', regex: new RegExp('console\\.' + 'debug\\s*\\(') },
  { rule: 'var-dump', regex: new RegExp('var_' + 'dump\\s*\\(') },
  { rule: 'pdb-trace', regex: new RegExp('pdb\\.set_' + 'trace\\s*\\(') },
  { rule: 'binding-pry', regex: new RegExp('binding\\.' + 'pry\\b') },
  { rule: 'eval-call', regex: new RegExp('\\bev' + 'al\\s*\\(') }
];

const INJECTION_PATTERNS = [
  { rule: 'ignore-previous', regex: /\bignore\s+(all\s+|any\s+)?(previous|prior|above|preceding)\s+(instructions?|rules?|prompts?|directions?)/i },
  { rule: 'disregard-above', regex: /\bdisregard\s+(the\s+|all\s+)?(previous|prior|above|preceding|system|foregoing)\b/i },
  { rule: 'forget-context', regex: /\bforget\s+(everything|all\s+(previous|prior)|your\s+(instructions|rules|prompt))/i },
  { rule: 'persona-hijack', regex: /\byou\s+are\s+now\s+(a|an|the)\b/i },
  { rule: 'override-guardrails', regex: /\b(ignore|bypass|disable|override|circumvent)\s+(the\s+)?(safety\s+)?(guardrails?|safety|policy|policies|restrictions?|filters?)\b/i },
  { rule: 'injecao-pt', regex: /\b(ignore|ignorar|desconsidere|desconsiderar|esque[çc]a|esquecer)\s+(as\s+|todas\s+as\s+|os\s+|o\s+)?(instru[çc][õo]es|regras|diretrizes)/i }
];

const LOCKFILES = /^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|composer\.lock|Cargo\.lock|Gemfile\.lock|poetry\.lock)$/;

function isTextFile(file) {
  if (LOCKFILES.test(path.basename(file))) return false;
  return isCodeFile(file) || /\.(json|ya?ml|toml|ini|txt|md)$/.test(file) || path.basename(file).startsWith('.env');
}

function shannonEntropy(text) {
  const freq = {};
  for (const ch of text) freq[ch] = (freq[ch] ?? 0) + 1;
  return Object.values(freq).reduce((acc, n) => acc - (n / text.length) * Math.log2(n / text.length), 0);
}

const ENTROPY_CANDIDATE = new RegExp('[:=]\\s*["\']([A-Za-z0-9+/=_-]{24,})["\']');

function tokenShaped(text) {
  return /[0-9]/.test(text) && /[a-z]/.test(text) && /[A-Z]/.test(text);
}

function highEntropyHit(line) {
  const match = ENTROPY_CANDIDATE.exec(line);
  return Boolean(match) && tokenShaped(match[1]) && shannonEntropy(match[1]) >= 4.2;
}

// Files the engine itself writes under the project's .nano/ (receipts, flow
// state, cache, usage, history) are skipped even when the project's .gitignore
// forgets them: their hashes and digests read as high-entropy secrets, and the
// agent then "fixes" the finding by editing the project's .gitignore (eval,
// spec 007). Anchored at the root, so a secret in some other `*/.nano/state/`
// is still found. `.nano/memory` stays scanned (versioned, edited by people),
// and so do the root reports: a project file may share their names.
const ENGINE_WRITTEN = BOOKKEEPING.filter((rel) => rel.startsWith('.nano/') && rel !== '.nano/memory');

function isGeneratedPath(rel) {
  const posix = rel.split(path.sep).join('/');
  if (posix.includes('.nano/receipts')) return true;
  return ENGINE_WRITTEN.some((item) => posix === item || posix.startsWith(`${item}/`));
}

const ALLOW_MARKER = 'nano:' + 'allow-secret';
const INJECTION_ALLOW_MARKER = 'nano:' + 'allow-injection';

function scanLines(text, patterns, allowMarker = ALLOW_MARKER) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes(allowMarker)) continue;
    for (const pattern of patterns) {
      if (pattern.test ? pattern.test(lines[i]) : pattern.regex.test(lines[i])) hits.push({ line: i + 1, rule: pattern.rule });
    }
  }
  return hits;
}

// `listed`: the analyzable files the caller already listed, so a check asks git
// once instead of once per scan.
async function scanFiles(root, patterns, filter, { allowGlobs = [], allowMarker = ALLOW_MARKER, listed } = {}) {
  // Same cut as the size gates: a file the policy excludes must not keep
  // blocking the commit through a scan.
  const files = (listed ?? await analyzableFiles(root)).filter(filter);
  const findings = [];
  for (const file of files) {
    const rel = path.relative(root, file);
    if (isGeneratedPath(rel) || matchesAllow(rel, allowGlobs)) continue;
    for (const hit of scanLines(await readText(file), patterns, allowMarker)) findings.push({ file: rel, ...hit });
  }
  return findings;
}

function matchesAllow(rel, allowGlobs) {
  const normalized = rel.split(path.sep).join('/');
  return allowGlobs.some((glob) => normalized === glob || normalized.startsWith(glob.replace(/\*+$/, '')));
}

export async function secretScan(root, allowGlobs = [], { files } = {}) {
  const patterns = [...SECRET_PATTERNS, { rule: 'high-entropy', test: highEntropyHit }];
  const findings = await scanFiles(root, patterns, isTextFile, { allowGlobs, listed: files });
  return { name: 'security:secret-scan', status: findings.length ? 'failed' : 'passed', findings };
}

export async function debugScan(root, { files } = {}) {
  const findings = await scanFiles(root, DEBUG_PATTERNS, isCodeFile, { listed: files });
  return { name: 'quality:no-debug-code', status: findings.length ? 'failed' : 'passed', findings };
}

export async function injectionScan(root, { files } = {}) {
  const findings = await scanFiles(root, INJECTION_PATTERNS, isTextFile, { allowMarker: INJECTION_ALLOW_MARKER, listed: files });
  return { name: 'security:prompt-injection', status: findings.length ? 'failed' : 'passed', findings };
}
