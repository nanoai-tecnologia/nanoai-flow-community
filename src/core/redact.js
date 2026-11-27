// Secret redaction for text that leaves the engine (HTTP error bodies, CI log
// tails): the known secret values, then token shapes of the SCM providers.

const MIN_SECRET = 8;
const PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_\w{20,}/g,
  /\bglpat-[\w-]{20,}/g,
  /\b(?:Bearer|Basic|token)\s+[\w.~+/=-]{8,}/gi,
  /\/\/[^/\s:@]+:[^/\s@]+@/g
];

export function redact(text, secrets = []) {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= MIN_SECRET) out = out.split(secret).join('[redacted]');
  }
  return PATTERNS.reduce((value, pattern) => value.replace(pattern, '[redacted]'), out);
}
