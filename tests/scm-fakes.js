import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseRemote } from '../src/core/scm-resolve.js';

// Fakes for the SCM tests: no real network, no real CLI, no real ~/.nano.

const NO_HOME = path.join(tmpdir(), 'nano-scm-no-home');

/** A route answer with a status other than 200 (e.g. a redirect). */
export const reply = (status, body = {}, location) => ({ __status: status, __location: location, body });

/** fetch that answers `routes` ("METHOD substring" → body) and records every call. */
export function fakeFetch(routes = {}) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, method: options.method, headers: options.headers, redirect: options.redirect, body: options.body ? JSON.parse(options.body) : undefined });
    const key = Object.keys(routes).find((route) => {
      const [method, part] = route.split(' ');
      return method === options.method && url.includes(part);
    });
    const answer = key ? routes[key] : reply(404, { message: 'not found' });
    const { __status: status = 200, __location: location, body = answer } = answer?.__status ? answer : { body: answer };
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: status >= 200 && status < 300, status, headers: { get: (name) => (name === 'location' ? location : null) }, text: async () => text };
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
