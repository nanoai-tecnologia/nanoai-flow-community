import { redact } from './redact.js';

// The only network door of the SCM integration. Every request is checked by
// `allow` (user allowlist + https, scm-trust.js) before it leaves; redirects
// are never followed with the credential, and error bodies are redacted.

const defaultFetch = (url, options) => fetch(url, options);

function authorization(credential) {
  if (credential.scheme === 'bearer') return `Bearer ${credential.secret}`;
  return `Basic ${Buffer.from(`${credential.user ?? ''}:${credential.secret}`).toString('base64')}`;
}

function parse(text) {
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

function errorDetail(text) {
  const data = parse(text);
  return String(data.message ?? data.error?.message ?? data.error ?? text).slice(0, 200);
}

const isRedirect = (response) => response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400);

// A signed download URL (GitHub job logs): one hop, https, no credential.
async function unauthenticated(session, response) {
  const location = response.headers?.get?.('location') ?? '';
  if (!location.startsWith('https://')) throw new Error(`${session.provider}: redirecionamento sem destino https recusado`);
  const next = await session.fetchImpl(location, { method: 'GET', redirect: 'manual' });
  if (!next.ok) throw new Error(`${session.provider}: HTTP ${next.status} no download redirecionado`);
  return next.text();
}

async function request(session, method, target, { body, follow = false } = {}) {
  const url = new URL(/^https?:/.test(target) ? target : `${session.baseUrl}${target}`).href;
  session.allow(url);
  const response = await session.fetchImpl(url, { method, headers: session.headers, redirect: 'manual', ...(body ? { body: JSON.stringify(body) } : {}) });
  if (isRedirect(response)) {
    if (follow) return unauthenticated(session, response);
    throw new Error(`${session.provider}: redirecionamento HTTP ${response.status} recusado (a credencial não segue redirect)`);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`${session.provider}: HTTP ${response.status} — ${redact(errorDetail(text), session.secrets)}`);
  return text;
}

/** `{ get, post, text }` bound to an allowed base URL and the credential. */
export function httpClient({ provider, baseUrl, credential, allow, secrets = [], fetchImpl = defaultFetch }) {
  allow(baseUrl);
  const headers = { authorization: authorization(credential), accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'nano-engine' };
  const session = { provider, baseUrl, allow, headers, fetchImpl, secrets: [credential.secret, ...secrets] };
  return {
    get: async (target) => parse(await request(session, 'GET', target)),
    post: async (target, body) => parse(await request(session, 'POST', target, { body })),
    text: (target) => request(session, 'GET', target, { follow: true })
  };
}
