import { redact } from './redact.js';

// The only network door of the SCM integration. Every request is checked by
// `allow` (user allowlist + https, scm-trust.js) before it leaves and has a
// timeout; redirects never carry the credential, and error bodies are
// redacted before they are cut.

const TIMEOUT_MS = 30000;
const MAX_DOWNLOAD = 5 * 1024 * 1024;
const IP_LITERAL = /^\[|^\d{1,3}(\.\d{1,3}){3}$/;

const defaultFetch = (url, options) => fetch(url, options);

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

async function request(session, method, target, { body, follow = false } = {}) {
  const url = new URL(/^https?:/.test(target) ? target : `${session.baseUrl}${target}`).href;
  session.allow(url);
  const options = { method, headers: session.headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...(body ? { body: JSON.stringify(body) } : {}) };
  const response = await session.fetchImpl(url, options);
  if (isRedirect(response)) {
    if (follow) return unauthenticated(session, response);
    throw new Error(`${session.provider}: redirecionamento HTTP ${response.status} recusado (a credencial não segue redirect)`);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`${session.provider}: HTTP ${response.status} — ${errorDetail(text, session.secrets)}`);
  return text;
}

/** `{ get, post, text }` bound to an allowed base URL and the credential. */
export function httpClient({ provider, baseUrl, credential, allow, secrets = [], downloadHosts = [], fetchImpl = defaultFetch }) {
  allow(baseUrl);
  const headers = { authorization: authorization(credential), accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'nano-engine' };
  const session = { provider, baseUrl, allow, headers, fetchImpl, downloadHosts, secrets: [credential.secret, ...secrets] };
  return {
    get: async (target) => parse(await request(session, 'GET', target)),
    post: async (target, body) => parse(await request(session, 'POST', target, { body })),
    text: (target) => request(session, 'GET', target, { follow: true })
  };
}
