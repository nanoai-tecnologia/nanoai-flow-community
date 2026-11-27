import { gitRun } from './git.js';

// Which SCM the project uses: explicit flag > `scm.provider` in
// .nano/project.yml > host of the `origin` remote. Self-hosted hosts are
// declared in `scm.hosts` (host: provider).

const ALIASES = { 'azure-devops': 'azure', azuredevops: 'azure' };
const PUBLIC_HOSTS = [[/^github\.com$/, 'github'], [/^gitlab\./, 'gitlab'], [/^bitbucket\.org$/, 'bitbucket'], [/(^|\.)dev\.azure\.com$|\.visualstudio\.com$/, 'azure']];
// `local` is what init writes by default, so it does not block detection.
const UNSET = new Set(['', 'auto', 'local']);

const normalize = (value) => {
  const id = String(value ?? '').trim().toLowerCase();
  return ALIASES[id] ?? id;
};

/** `{ host, path }` of a git remote URL (https, ssh or scp-like), or null. */
export function parseRemote(url) {
  const text = String(url ?? '').trim();
  const match = text.match(/^[a-z][\w+.-]*:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i)
    ?? text.match(/^(?:[^@/]+@)?([^:/]+):(?!\/\/)(.+?)(?:\.git)?$/);
  return match ? { host: match[1].toLowerCase(), path: match[2] } : null;
}

export function providerForHost(host, hosts = {}) {
  const declared = normalize(hosts?.[host]);
  if (declared) return declared;
  return PUBLIC_HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? null;
}

/** `{ provider, source }`; provider `local` when nothing points at a remote SCM. */
export function pickProvider(flag, config = {}, remote = null) {
  if (flag && normalize(flag) !== 'auto') return { provider: normalize(flag), source: 'flag' };
  if (!UNSET.has(normalize(config.provider))) return { provider: normalize(config.provider), source: 'project.yml' };
  const detected = remote && providerForHost(remote.host, config.hosts);
  return detected ? { provider: detected, source: 'remote' } : { provider: 'local', source: 'default' };
}

/** The remote names this provider's repository unless its host belongs to another one. */
export function ownRemote(provider, remote, hosts) {
  if (!remote) return null;
  const owner = providerForHost(remote.host, hosts);
  return !owner || owner === provider ? remote : null;
}

export async function originRemote(root) {
  const result = await gitRun(root, ['remote', 'get-url', 'origin']);
  return result.ok ? parseRemote(result.stdout) : null;
}
