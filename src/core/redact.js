// Secret redaction for text that leaves the engine (HTTP error bodies, CI log
// tails): every known credential value, whatever its length, in raw,
// JSON-escaped and Basic (base64 of `:secret`) forms, then the token shapes of
// the SCM providers. Callers add base64(`user:secret`) for Basic credentials.

const PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_\w{20,}/g,
  /\bgl(?:pat|dt|rt)-[\w-]{20,}/g,
  /\bATBB[A-Za-z0-9]{20,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g,
  /\b(?:Bearer|Basic|token)\s+[\w.~+/=-]{8,}/gi,
  /\/\/[^/\s:@]+:[^/\s@]+@/g
];

const base64 = (text) => Buffer.from(text).toString('base64');
const forms = (secret) => [secret, JSON.stringify(secret).slice(1, -1), base64(`:${secret}`)];

export function redact(text, secrets = []) {
  const known = [...new Set(secrets.filter((secret) => typeof secret === 'string' && secret).flatMap(forms))].sort((a, b) => b.length - a.length);
  const out = known.reduce((value, secret) => value.split(secret).join('[redacted]'), String(text ?? ''));
  return PATTERNS.reduce((value, pattern) => value.replace(pattern, '[redacted]'), out);
}
