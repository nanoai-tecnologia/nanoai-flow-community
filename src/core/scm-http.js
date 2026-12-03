import { redact } from './redact.js';
import { sharedGovernor } from './scm-governor.js';

// The only network door of the SCM integration. Every request is checked by
// `allow` (user allowlist + https, scm-trust.js) before it leaves and has a
// timeout; redirects never carry the credential, and error bodies are
// redacted before they are cut.

const TIMEOUT_MS = 30000;
const MAX_DOWNLOAD = 5 * 1024 * 1024;
const IP_LITERAL = /^\[|^\d{1,3}(\.\d{1,3}){3}$/;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const MAX_RETRIES = 3;

const defaultFetch = (url, options) => fetch(url, options);
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A GET is safe to repeat; a POST only on 429, where the server rejected it
// before running, so it did not execute. A write that may have run is never
// retried, so resilience never duplicates a write (spec 008 F8b).
const retryable = (method, status) => RETRYABLE.has(status) && (method === 'GET' || status === 429);

// Honor Retry-After (seconds); else exponential backoff with jitter, capped.
function backoffMs(response, attempt) {
  const after = Number(response.headers?.get?.('retry-after'));
  if (Number.isFinite(after) && after >= 0) return Math.min(after * 1000, 30000);
  return Math.min(500 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250);
}

function authorization(credential) {
  if (credential.scheme === 'bearer') return `Bearer ${credential.secret}`;
  return `Basic ${Buffer.from(`${credential.user ?? ''}:${credential.secret}`).toString('base64')}`;
}

function parse(text) {
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

function errorDetail(text, secrets) {
  const data = parse(text);
  return redact(String(data.message ?? data.error?.message ?? data.error ?? text), secrets).slice(0, 200);
}

const isRedirect = (response) => response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400);

/** Only https, a provider's signed-download host, and never an IP literal (no metadata endpoints, no LAN). */
function downloadTarget(session, location) {
  let url;
  try { url = new URL(location); } catch { url = null; }
  const host = url?.hostname.toLowerCase() ?? '';
  const signed = session.downloadHosts.some((suffix) => host.endsWith(suffix));
  if (url?.protocol !== 'https:' || IP_LITERAL.test(host) || !signed) throw new Error(`${session.provider}: redirecionamento para destino não permitido recusado`);
  return url.href;
}

// The tail of a body, bounded in memory: logs matter at the end.
async function boundedText(response) {
  const reader = response.body?.getReader?.();
  if (!reader) return (await response.text()).slice(-MAX_DOWNLOAD);
  const decoder = new TextDecoder();
  let text = '';
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text = (text + decoder.decode(chunk.value, { stream: true })).slice(-MAX_DOWNLOAD);
  return text;
}

// A signed download URL (GitHub job logs): one hop, no credential.
async function unauthenticated(session, response) {
  const target = downloadTarget(session, response.headers?.get?.('location') ?? '');
  const next = await session.fetchImpl(target, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!next.ok) throw new Error(`${session.provider}: HTTP ${next.status} no download redirecionado`);
  return boundedText(next);
}

// One request with the retry loop: a retryable status waits backoffMs and
// tries again (fresh timeout each attempt) up to session.maxRetries.
async function send(session, method, url, options) {
  let response = await session.fetchImpl(url, options);
  for (let attempt = 0; retryable(method, response.status) && attempt < session.maxRetries; attempt += 1) {
    await session.sleep(backoffMs(response, attempt));
    response = await session.fetchImpl(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  }
  return response;
}

// The retry loop runs inside the per-host governor (ADR 0013): the breaker may
// refuse before the first attempt, and a retryable final status counts as a
// provider failure so a sick host trips it. The open breaker is said in pt-BR.
async function governed(session, method, url, options) {
  const host = new URL(url).hostname;
  const failed = (response) => RETRYABLE.has(response.status);
  try {
    return await session.governor.run(host, () => send(session, method, url, options), failed);
  } catch (error) {
    if (error.code === 'CIRCUIT_OPEN') throw new Error(`${session.provider}: disjuntor aberto para ${host}; aguardando recuperação do provedor`);
    throw error;
  }
}

async function request(session, method, target, { body, follow = false, conditional } = {}) {
  const url = new URL(/^https?:/.test(target) ? target : `${session.baseUrl}${target}`).href;
  session.allow(url);
  const headers = typeof conditional === 'string' ? { ...session.headers, 'if-none-match': conditional } : session.headers;
  const response = await governed(session, method, url, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...(body ? { body: JSON.stringify(body) } : {}) });
  if (conditional && response.status === 304) return { notModified: true }; // 304 is Not Modified, not a redirect
  if (isRedirect(response)) {
    if (follow) return unauthenticated(session, response);
    throw new Error(`${session.provider}: redirecionamento HTTP ${response.status} recusado (a credencial não segue redirect)`);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`${session.provider}: HTTP ${response.status} — ${errorDetail(text, session.secrets)}`);
  return conditional ? { notModified: false, etag: response.headers?.get?.('etag') ?? null, data: parse(text) } : text;
}

/** `{ get, post, text }` bound to an allowed base URL and the credential. */
export function httpClient({ provider, baseUrl, credential, allow, secrets = [], downloadHosts = [], fetchImpl = defaultFetch, maxRetries = MAX_RETRIES, sleep = realSleep, governor = sharedGovernor }) {
  allow(baseUrl);
  const headers = { authorization: authorization(credential), accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'nano-engine' };
  const session = { provider, baseUrl, allow, headers, fetchImpl, downloadHosts, secrets: [credential.secret, ...secrets], maxRetries, sleep, governor };
  return {
    get: async (target) => parse(await request(session, 'GET', target)),
    post: async (target, body) => parse(await request(session, 'POST', target, { body })),
    text: (target) => request(session, 'GET', target, { follow: true }),
    // Conditional GET for the wait layer (spec 008 F8/F8b): with an etag, a 304
    // comes back as { notModified: true } with no body; else { etag, data }.
    getIf: (target, etag) => request(session, 'GET', target, { conditional: etag || true })
  };
}
