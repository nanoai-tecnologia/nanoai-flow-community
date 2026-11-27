import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseRemote } from '../src/core/scm-resolve.js';

// Fakes for the SCM tests: no real network, no real CLI.

/** fetch that answers `routes` ("METHOD substring" → body) and records every call. */
export function fakeFetch(routes = {}) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, method: options.method, headers: options.headers, body: options.body ? JSON.parse(options.body) : undefined });
    const key = Object.keys(routes).find((route) => {
      const [method, part] = route.split(' ');
      return method === options.method && url.includes(part);
    });
    const body = key ? routes[key] : { message: 'not found' };
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: Boolean(key), status: key ? 200 : 404, text: async () => text };
  };
  return { fetch, calls };
}

export async function tmpRoot(dotenv) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-scm-'));
  if (dotenv) await writeFile(path.join(root, '.env'), dotenv);
  return root;
}

/** deps for scmContext/scm-read: a remote URL, an env and a fetch; the CLI finds nothing. */
export function deps(remoteUrl, env, fetch, extra = {}) {
  return { remote: parseRemote(remoteUrl), env, fetch, cli: async () => null, branch: 'feat/x', sha: 'abc123', ...extra };
}
