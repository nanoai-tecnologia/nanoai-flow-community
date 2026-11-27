import { spawn } from 'node:child_process';
import path from 'node:path';
import { readText } from './fs.js';

// Where an SCM credential comes from: process.env, then the project's .env
// (read, never written), then the login the user already has in the
// provider's CLI. A provider is enabled only when one is found. The secret
// stays inside the returned object; callers publish `source` only.

const SOURCES = {
  github: { tokens: ['NANO_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', 'NANO_SCM_TOKEN'], hint: 'defina NANO_GITHUB_TOKEN (ambiente ou .env) ou rode `gh auth login`' },
  gitlab: { tokens: ['NANO_GITLAB_TOKEN', 'GITLAB_TOKEN', 'NANO_SCM_TOKEN'], hint: 'defina NANO_GITLAB_TOKEN (ambiente ou .env) ou rode `glab auth login`' },
  bitbucket: { tokens: ['NANO_BITBUCKET_TOKEN', 'BITBUCKET_TOKEN', 'NANO_SCM_TOKEN'], basic: ['NANO_BITBUCKET_USERNAME', 'NANO_BITBUCKET_APP_PASSWORD'], hint: 'defina NANO_BITBUCKET_TOKEN ou NANO_BITBUCKET_USERNAME + NANO_BITBUCKET_APP_PASSWORD (ambiente ou .env)' },
  // An Azure DevOps PAT goes as Basic with an empty user.
  azure: { pat: ['NANO_AZURE_DEVOPS_PAT', 'AZURE_DEVOPS_EXT_PAT'], tokens: ['SYSTEM_ACCESSTOKEN'], hint: 'defina NANO_AZURE_DEVOPS_PAT (ambiente ou .env) ou rode `az login`' }
};

const AZURE_DEVOPS_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';

export const credentialHint = (provider) => SOURCES[provider]?.hint ?? `sem adapter para ${provider}`;

export function parseDotenv(text) {
  const values = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const quoted = match[2].match(/^(['"])(.*)\1$/);
    values[match[1]] = quoted ? quoted[2] : match[2].replace(/\s+#.*$/, '');
  }
  return values;
}

/**
 * Credential layers in precedence order: process.env, then the project's .env.
 * The .env may supply a credential, never a destination (URLs and repos are
 * read from process.env only, scm.js).
 */
export async function projectEnv(root, env = process.env) {
  const dotenv = parseDotenv(await readText(path.join(root, '.env'), ''));
  return { layers: [{ source: 'env', values: env }, { source: '.env', values: dotenv }] };
}

const CREDENTIAL_NAMES = [...new Set(Object.values(SOURCES).flatMap((spec) => [...spec.tokens, ...(spec.pat ?? []), ...(spec.basic ?? [])]))];

/** Every credential value in reach (env and .env), for redaction. */
export const knownSecrets = (env) => env.layers.flatMap(({ values }) => CREDENTIAL_NAMES.map((name) => values[name]).filter(Boolean));

function spawnText(bin, args) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    // `az` is a .cmd on Windows and needs a shell; its arguments are constants, never input.
    const shell = process.platform === 'win32' && bin === 'az';
    try { child = shell ? spawn([bin, ...args].join(' '), { windowsHide: true, timeout: 8000, shell }) : spawn(bin, args, { windowsHide: true, timeout: 8000 }); } catch { resolve(null); return; }
    child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? out.trim() || null : null));
  });
}

const CLI = {
  github: (host) => spawnText('gh', ['auth', 'token', '--hostname', host ?? 'github.com']),
  gitlab: (host) => spawnText('glab', ['config', 'get', 'token', '--host', host ?? 'gitlab.com']),
  azure: () => spawnText('az', ['account', 'get-access-token', '--resource', AZURE_DEVOPS_RESOURCE, '--query', 'accessToken', '-o', 'tsv'])
};
const CLI_NAME = { github: 'gh', gitlab: 'glab', azure: 'az' };

export const cliToken = (provider, host) => CLI[provider]?.(host) ?? null;

function fromLayer(spec, { source, values }) {
  const pat = (spec.pat ?? []).find((name) => values[name]);
  if (pat) return { scheme: 'basic', user: '', secret: values[pat], source: `${source}:${pat}` };
  const token = spec.tokens.find((name) => values[name]);
  if (token) return { scheme: 'bearer', secret: values[token], source: `${source}:${token}` };
  const [user, password] = spec.basic ?? [];
  if (user && values[user] && values[password]) return { scheme: 'basic', user: values[user], secret: values[password], source: `${source}:${user}` };
  return null;
}

/** `{ scheme, user?, secret, source }` or null. `cli` is injectable for tests. */
export async function discoverCredential(provider, env, { host, cli = cliToken } = {}) {
  const spec = SOURCES[provider];
  if (!spec) return null;
  for (const layer of env.layers) {
    const found = fromLayer(spec, layer);
    if (found) return found;
  }
  const secret = await cli(provider, host);
  return secret ? { scheme: 'bearer', secret, source: `cli:${CLI_NAME[provider]}` } : null;
}
