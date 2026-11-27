// The only network door of the SCM integration: requests to the project's own
// SCM host, with the user's credential, and only after one was found. A URL
// outside that host is refused, so the credential never travels elsewhere.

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

/** `{ get, post, text }` bound to the SCM's base URL and credential. */
export function httpClient({ provider, baseUrl, credential, fetchImpl = defaultFetch }) {
  const origin = new URL(baseUrl).origin;
  const headers = { authorization: authorization(credential), accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'nano-engine' };
  async function request(method, target, body) {
    const url = new URL(/^https?:/.test(target) ? target : `${baseUrl}${target}`);
    if (url.origin !== origin) throw new Error(`${provider}: destino fora do host do SCM (${url.host})`);
    const response = await fetchImpl(url.href, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${provider}: HTTP ${response.status} — ${errorDetail(text)}`);
    return text;
  }
  return {
    get: async (target) => parse(await request('GET', target)),
    post: async (target, body) => parse(await request('POST', target, body)),
    text: (target) => request('GET', target)
  };
}
