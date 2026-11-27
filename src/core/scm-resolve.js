import { gitRun } from './git.js';
import { providerForHost } from './scm-trust.js';

// Which SCM the project uses: explicit flag > `scm.provider` in
// .nano/project.yml (`local` opts the project out) > host of the `origin`
// remote. Detection only picks a provider; where the credential may go is
// decided by the user's allowlist (scm-trust.js).

const ALIASES = { 'azure-devops': 'azure', azuredevops: 'azure' };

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

/**
 * `{ provider, source }`; `local` when nothing points at a remote SCM.
 * `detect: false` (creating a change request without the user's opt-in) skips
 * the project config and the remote: publishing needs an explicit choice.
 */
export function pickProvider(flag, config = {}, remote = null, { detect = true, trust = { urls: {} } } = {}) {
  if (flag && normalize(flag) !== 'auto') return { provider: normalize(flag), source: 'flag' };
  const configured = normalize(config.provider);
  if (configured === 'local') return { provider: 'local', source: 'project.yml' };
  if (!detect) return { provider: 'local', source: 'default' };
  if (configured && configured !== 'auto') return { provider: configured, source: 'project.yml' };
  const detected = remote && providerForHost(remote.host, trust);
  return detected ? { provider: detected, source: 'remote' } : { provider: 'local', source: 'default' };
}

export async function originRemote(root) {
  const result = await gitRun(root, ['remote', 'get-url', 'origin']);
  return result.ok ? parseRemote(result.stdout) : null;
}
