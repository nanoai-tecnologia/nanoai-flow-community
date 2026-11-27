import os from 'node:os';
import path from 'node:path';
import { readText } from './fs.js';

// Where an SCM credential may be sent. Only the public SCM hosts and the URLs
// the USER declares (process.env or ~/.nano/scm.json) are allowed — never a
// file the agent can write: .nano/project.yml, the project's .env or the git
// remote can pick among allowed hosts, not add one.

const PUBLIC = {
  github: { api: 'https://api.github.com', hosts: ['github.com', 'api.github.com'] },
  gitlab: { api: 'https://gitlab.com/api/v4', hosts: ['gitlab.com'] },
  bitbucket: { api: 'https://api.bitbucket.org/2.0', hosts: ['bitbucket.org', 'api.bitbucket.org'] },
  azure: { api: null, hosts: ['dev.azure.com', 'ssh.dev.azure.com'], suffix: '.visualstudio.com' }
};
export const URL_ENV = { github: 'NANO_GITHUB_API_URL', gitlab: 'NANO_GITLAB_URL', bitbucket: 'NANO_BITBUCKET_URL', azure: 'NANO_AZURE_DEVOPS_URL' };
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const hostOf = (url) => {
  try { return new URL(url).host.toLowerCase(); } catch { return null; }
};

function parse(text) {
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

/** The user's trust: `{ urls, allowLocalhost, remoteChangeRequests }` from process.env, then ~/.nano/scm.json. */
export async function userTrust(env = process.env, home = os.homedir()) {
  const file = parse(await readText(path.join(home, '.nano', 'scm.json'), ''));
  const urls = Object.fromEntries(Object.keys(PUBLIC).map((id) => [id, env[URL_ENV[id]] || file.urls?.[id]]).filter(([, url]) => url));
  return {
    urls,
    allowLocalhost: env.NANO_SCM_ALLOW_LOCALHOST === '1' || file.allowLocalhost === true,
    remoteChangeRequests: env.NANO_SCM_REMOTE_CHANGE_REQUESTS === '1' || file.remoteChangeRequests === true
  };
}

const isPublic = (provider, host) => PUBLIC[provider].hosts.includes(host) || Boolean(PUBLIC[provider].suffix && host.endsWith(PUBLIC[provider].suffix));

export function trustedHost(provider, host, trust) {
  if (!PUBLIC[provider] || !host) return false;
  return isPublic(provider, host) || (Boolean(trust.urls[provider]) && hostOf(trust.urls[provider]) === host);
}

/** Provider of a remote host: an allowed host, or a gitlab.* host still to be allowed. */
export function providerForHost(host, trust) {
  return Object.keys(PUBLIC).find((id) => trustedHost(id, host, trust)) ?? (/^gitlab\./.test(host) ? 'gitlab' : null);
}

/** API base: the public API when the repository is on a public host, else the user's URL. */
export function apiBase(provider, trust, remote, repo) {
  const user = trust.urls[provider]?.replace(/\/$/, '');
  if (provider === 'azure') return user ?? `https://dev.azure.com/${encodeURIComponent(repo.org)}`;
  if (!user || (remote && isPublic(provider, remote.host))) return PUBLIC[provider].api;
  return provider === 'gitlab' ? `${user}/api/v4` : user;
}

/** Throws unless `url` is https (or opted-in loopback http) on a host allowed for the provider. */
export function assertTrusted(provider, url, trust) {
  const target = new URL(url);
  const host = target.host.toLowerCase();
  if (!trustedHost(provider, host, trust)) throw new Error(`${provider}: host ${host} fora da allowlist do usuário (${URL_ENV[provider]} no ambiente ou ~/.nano/scm.json)`);
  const loopback = target.protocol === 'http:' && LOOPBACK.has(target.hostname) && trust.allowLocalhost;
  if (target.protocol !== 'https:' && !loopback) throw new Error(`${provider}: só https (http em localhost exige NANO_SCM_ALLOW_LOCALHOST=1)`);
}
