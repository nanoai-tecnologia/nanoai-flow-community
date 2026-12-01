import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRemote, pickProvider } from '../src/core/scm-resolve.js';
import { providerForHost, trustedHost, apiBase } from '../src/core/scm-trust.js';
import { parseDotenv, projectEnv, discoverCredential } from '../src/core/scm-credentials.js';
import { scmContext, publicView, providerCapabilities, createChangeRequest } from '../src/core/scm.js';
import { httpClient } from '../src/core/scm-http.js';
import { fakeFetch, tmpRoot, deps } from './scm-fakes.js';

test('parseRemote lê https, ssh e scp', () => {
  assert.deepEqual(parseRemote('https://github.com/acme/app.git'), { host: 'github.com', path: 'acme/app' });
  assert.deepEqual(parseRemote('git@gitlab.acme.com:grupo/sub/app.git'), { host: 'gitlab.acme.com', path: 'grupo/sub/app' });
  assert.deepEqual(parseRemote('ssh://git@ssh.dev.azure.com:22/v3/org/proj/repo'), { host: 'ssh.dev.azure.com', path: 'v3/org/proj/repo' });
  assert.deepEqual(parseRemote('https://org@dev.azure.com/org/proj/_git/repo'), { host: 'dev.azure.com', path: 'org/proj/_git/repo' });
  assert.equal(parseRemote(''), null);
});

test('provedor: flag > scm.provider (local desliga) > host do remote; publicar sem opt-in fica local', () => {
  const remote = parseRemote('git@bitbucket.org:ws/app.git');
  assert.deepEqual(pickProvider('gitlab', { provider: 'local' }, remote), { provider: 'gitlab', source: 'flag' });
  assert.deepEqual(pickProvider(undefined, { provider: 'azure-devops' }, remote), { provider: 'azure', source: 'project.yml' });
  assert.deepEqual(pickProvider(undefined, { provider: 'local' }, remote), { provider: 'local', source: 'project.yml' });
  assert.deepEqual(pickProvider(undefined, { provider: 'auto' }, remote), { provider: 'bitbucket', source: 'remote' });
  assert.deepEqual(pickProvider(undefined, {}, remote, { detect: false }), { provider: 'local', source: 'default' });
  assert.deepEqual(pickProvider(undefined, {}, parseRemote('https://git.interno/app')), { provider: 'local', source: 'default' });
});

test('allowlist: hosts públicos fixos, self-hosted só pela URL do usuário', () => {
  const none = { urls: {} };
  const user = { urls: { gitlab: 'https://git.interno' } };
  assert.equal(providerForHost('acme.visualstudio.com', none), 'azure');
  assert.equal(providerForHost('gitlab.acme.com', none), 'gitlab');
  assert.equal(trustedHost('gitlab', 'gitlab.acme.com', none), false);
  assert.equal(providerForHost('git.interno', user), 'gitlab');
  assert.equal(apiBase('gitlab', user, parseRemote('https://git.interno/g/app'), 'g/app'), 'https://git.interno/api/v4');
  assert.equal(apiBase('gitlab', user, parseRemote('https://gitlab.com/g/app'), 'g/app'), 'https://gitlab.com/api/v4');
  assert.equal(apiBase('azure', none, null, { org: 'o' }), 'https://dev.azure.com/o');
});

test('parseDotenv: export, aspas, comentário e vazio', () => {
  assert.deepEqual(parseDotenv('export A=1\nB="x y"\nC=z # nota\n# D=no\nE=\n'), { A: '1', B: 'x y', C: 'z', E: '' });
});

test('credencial: env > .env > CLI', async () => {
  const root = await tmpRoot('NANO_GITHUB_TOKEN=do-dotenv\n');
  const cli = async () => 'do-cli';
  const fromEnv = await discoverCredential('github', await projectEnv(root, { GITHUB_TOKEN: 'do-env' }), { cli });
  assert.deepEqual([fromEnv.secret, fromEnv.source], ['do-env', 'env:GITHUB_TOKEN']);
  const fromDotenv = await discoverCredential('github', await projectEnv(root, {}), { cli });
  assert.deepEqual([fromDotenv.secret, fromDotenv.source], ['do-dotenv', '.env:NANO_GITHUB_TOKEN']);
  const fromCli = await discoverCredential('github', await projectEnv(await tmpRoot(), {}), { cli });
  assert.deepEqual([fromCli.scheme, fromCli.source], ['bearer', 'cli:gh']);
  assert.equal(await discoverCredential('github', await projectEnv(await tmpRoot(), {}), { cli: async () => null }), null);
});

test('credencial: PAT do Azure em Basic sem usuário; Bitbucket com app password', async () => {
  const env = await projectEnv(await tmpRoot(), { NANO_AZURE_DEVOPS_PAT: 'pat', NANO_BITBUCKET_USERNAME: 'u', NANO_BITBUCKET_APP_PASSWORD: 'p' });
  assert.deepEqual(await discoverCredential('azure', env), { scheme: 'basic', user: '', secret: 'pat', source: 'env:NANO_AZURE_DEVOPS_PAT' });
  assert.deepEqual(await discoverCredential('bitbucket', env), { scheme: 'basic', user: 'u', secret: 'p', source: 'env:NANO_BITBUCKET_USERNAME' });
});

test('sem credencial: provedor desabilitado com hint do que habilita', async () => {
  const ctx = await scmContext(await tmpRoot(), undefined, deps('https://github.com/acme/app', {}, null));
  assert.equal(ctx.enabled, false);
  assert.equal(ctx.provider, 'github');
  assert.match(ctx.hint, /NANO_GITHUB_TOKEN/);
  assert.match(ctx.hint, /gh auth login/);
  assert.equal(ctx.capabilities.pipelines, false);
});

test('sem repositório identificado: hint aponta remote ou variáveis do ambiente', async () => {
  const ctx = await scmContext(await tmpRoot(), 'gitlab', deps('', { NANO_GITLAB_TOKEN: 't' }, null));
  assert.equal(ctx.enabled, false);
  assert.match(ctx.hint, /NANO_\*/);
});

test('habilitado: a visão pública nunca carrega o segredo', async () => {
  const ctx = await scmContext(await tmpRoot(), undefined, deps('https://github.com/acme/app', { NANO_GITHUB_TOKEN: 'segredo-123' }, fakeFetch().fetch));
  assert.equal(ctx.enabled, true);
  assert.equal(ctx.credential, 'env:NANO_GITHUB_TOKEN');
  assert.doesNotMatch(JSON.stringify(publicView(ctx)), /segredo-123/);
});

test('providerCapabilities é verdadeiro: pipelines só com provedor habilitado; Bitbucket sem log', () => {
  assert.equal(providerCapabilities('gitlab').pipelines, false);
  assert.equal(providerCapabilities('gitlab', true).pipelines, true);
  assert.equal(providerCapabilities('bitbucket', true).pipelineLogs, false);
  assert.equal(providerCapabilities('azure', true).pipelineLogs, true);
  assert.equal(providerCapabilities('local', true).mode, 'local');
});

test('change request sem credencial cai no registro local com o hint', async () => {
  const root = await tmpRoot();
  const cr = await createChangeRequest(root, 'github', { title: 't', from: 'a', to: 'b' }, deps('https://github.com/acme/app', {}, null));
  assert.equal(cr.providerFallback, 'github');
  assert.match(cr.file, /change-requests/);
  assert.match(cr.notice, /NANO_GITHUB_TOKEN.*registrado localmente/);
});

test('cliente HTTP: Bearer/Basic, redirect manual e allow em toda requisição', async () => {
  const { fetch, calls } = fakeFetch({ 'GET /ok': {} });
  const seen = [];
  const allow = (url) => seen.push(url);
  const bearer = httpClient({ provider: 'github', baseUrl: 'https://api.github.com', credential: { scheme: 'bearer', secret: 's3' }, allow, fetchImpl: fetch });
  await bearer.get('/ok');
  assert.deepEqual([calls[0].headers.authorization, calls[0].redirect, seen], ['Bearer s3', 'manual', ['https://api.github.com', 'https://api.github.com/ok']]);
  const basic = httpClient({ provider: 'azure', baseUrl: 'https://dev.azure.com/org', credential: { scheme: 'basic', user: '', secret: 'pat' }, allow, fetchImpl: fetch });
  await basic.get('/ok');
  assert.equal(calls.at(-1).headers.authorization, `Basic ${Buffer.from(':pat').toString('base64')}`);
});
