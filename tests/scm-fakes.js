import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseRemote } from '../src/core/scm-resolve.js';

// Fakes for the SCM tests: no real network, no real CLI, no real ~/.nano.

const NO_HOME = path.join(tmpdir(), 'nano-scm-no-home');

/** A route answer with a status other than 200, plus optional response headers
 * (location, and `retryAfter`/`etag` for the resilience tests). */
export const reply = (status, body = {}, location, headers = {}) => ({ __status: status, __location: location, __headers: headers, body });

const header = (answer, name) => {
  if (name === 'location') return answer.__location ?? null;
  if (name === 'retry-after') return answer.__headers?.retryAfter ?? null;
  return answer.__headers?.[name] ?? null;
};

/** A route that answers its entries in order, one per call (for retry tests). */
export const seq = (...replies) => ({ __seq: replies });

/** fetch that answers `routes` ("METHOD substring" → body) and records calls. */
export function fakeFetch(routes = {}) {
  const calls = [];
  const cursor = {};
  const fetch = async (url, options) => {
    calls.push({ url, method: options.method, headers: options.headers, redirect: options.redirect, body: options.body ? JSON.parse(options.body) : undefined });
    const key = Object.keys(routes).find((route) => {
      const [method, part] = route.split(' ');
      return method === options.method && url.includes(part);
    });
    let value = key ? routes[key] : reply(404, { message: 'not found' });
    if (value?.__seq) { const i = Math.min(cursor[key] ?? 0, value.__seq.length - 1); cursor[key] = (cursor[key] ?? 0) + 1; value = value.__seq[i]; }
    const answer = value?.__status ? value : { __status: 200, body: value };
    const status = answer.__status ?? 200;
    const text = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body);
    return { ok: status >= 200 && status < 300, status, headers: { get: (name) => header(answer, name) }, text: async () => text };
  };
  return { fetch, calls };
}

export async function tmpRoot(dotenv, projectYml) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-scm-'));
  if (dotenv) await writeFile(path.join(root, '.env'), dotenv);
  if (projectYml) {
    await mkdir(path.join(root, '.nano'), { recursive: true });
    await writeFile(path.join(root, '.nano', 'project.yml'), projectYml);
  }
  return root;
}

/** deps for scmContext/scm-read: a remote URL, an env and a fetch; the CLI finds nothing. */
export function deps(remoteUrl, env, fetch, extra = {}) {
  return { remote: parseRemote(remoteUrl), env, fetch, cli: async () => null, home: NO_HOME, branch: 'feat/x', sha: 'abc123', ...extra };
}
