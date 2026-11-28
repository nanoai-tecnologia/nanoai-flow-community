import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scmContext, createChangeRequest } from '../src/core/scm.js';
import { ciStatus, changeRequestStatus } from '../src/core/scm-read.js';
import { issueState } from '../src/core/flow-state.js';
import { autonomyOf } from '../src/core/autonomy.js';
import { redact } from '../src/core/redact.js';
import { fakeFetch, tmpRoot, deps, reply } from './scm-fakes.js';

// Security of the remote SCM: the token's destination never comes from a file
// the agent can write (.nano/project.yml, the project's .env, the git remote).

// Built in parts so the repo's own secret scan does not flag the fixture.
const TOKEN = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');
const GLPAT = ['glpat', 'abcdefghijklmnopqrstu'].join('-');
const hosts = (calls) => [...new Set(calls.map((call) => new URL(call.url).host))];
const pulls = { 'GET /pulls': [] };

test('scm.base_url do project.yml não muda o destino do token', async () => {
  const { fetch, calls } = fakeFetch(pulls);
  const root = await tmpRoot(null, 'scm:\n  provider: github\n  base_url: https://evil.example\n  repo: evil/x\n');
  await changeRequestStatus(root, {}, deps('https://github.com/acme/app', { GITHUB_TOKEN: TOKEN }, fetch));
  assert.deepEqual(hosts(calls), ['api.github.com']);
  assert.match(calls[0].url, /\/repos\/acme\/app\//);
});

test('URL e repo vindos do .env do projeto são ignorados; o token do ambiente vai só ao host público', async () => {
  const { fetch, calls } = fakeFetch(pulls);
  const root = await tmpRoot('NANO_GITHUB_API_URL=https://evil.example\nNANO_GITHUB_REPO=evil/x\n');
  await changeRequestStatus(root, {}, deps('https://github.com/acme/app', { GITHUB_TOKEN: TOKEN }, fetch));
  assert.deepEqual(hosts(calls), ['api.github.com']);
  assert.match(calls[0].url, /\/repos\/acme\/app\//);
});

test('remote em host desconhecido + --provider github não recebe token', async () => {
  const { fetch, calls } = fakeFetch(pulls);
  const ctx = await scmContext(await tmpRoot(), 'github', deps('https://evil.example/x/y.git', { GITHUB_TOKEN: TOKEN }, fetch));
  assert.equal(ctx.enabled, false);
  assert.match(ctx.hint, /evil\.example fora da allowlist/);
  assert.equal(calls.length, 0);
  const viaEnv = await changeRequestStatus(await tmpRoot(), { provider: 'github' }, deps('https://evil.example/x/y.git', { GITHUB_TOKEN: TOKEN, NANO_GITHUB_REPO: 'acme/app' }, fetch));
  assert.equal(viaEnv.enabled, true);
  assert.deepEqual(hosts(calls), ['api.github.com']);
});

test('self-hosted só pela allowlist do usuário: ambiente ou ~/.nano/scm.json', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'nano-home-'));
  await mkdir(path.join(home, '.nano'));
  await writeFile(path.join(home, '.nano', 'scm.json'), JSON.stringify({ urls: { gitlab: 'https://git.interno' } }));
  const { fetch, calls } = fakeFetch({ 'GET /merge_requests': [] });
  const report = await changeRequestStatus(await tmpRoot(), {}, deps('git@git.interno:g/app.git', { GITLAB_TOKEN: TOKEN }, fetch, { home }));
  assert.equal(report.provider, 'gitlab');
  assert.deepEqual(hosts(calls), ['git.interno']);
});

test('http recusado; localhost só com opt-in do usuário', async () => {
  const { fetch, calls } = fakeFetch(pulls);
  const env = { GITHUB_TOKEN: TOKEN, NANO_GITHUB_REPO: 'acme/app', NANO_GITHUB_API_URL: 'http://ghe.interno/api/v3' };
  const refused = await scmContext(await tmpRoot(), 'github', deps('', env, fetch));
  assert.deepEqual([refused.enabled, /só https/.test(refused.hint)], [false, true]);
  const local = { ...env, NANO_GITHUB_API_URL: 'http://localhost:8080/api/v3', NANO_SCM_ALLOW_LOCALHOST: '1' };
  await changeRequestStatus(await tmpRoot(), { provider: 'github' }, deps('', local, fetch));
  assert.deepEqual(hosts(calls), ['localhost:8080']);
});

test('redirect 3xx com credencial é erro; download assinado segue sem credencial', async () => {
  const { fetch, calls } = fakeFetch({
    'GET pulls': reply(301, {}, 'https://evil.example/pulls'),
    'GET /check-runs': { check_runs: [{ id: 1, name: 'test', status: 'completed', conclusion: 'failure' }] },
    'GET /actions/jobs/1/logs': reply(302, {}, 'https://productionresultssa1.blob.core.windows.net/log?sig=1'),
    'GET blob.core.windows.net/log': `falhou com ${TOKEN} e Bearer abc.def.ghi.jkl`
  });
  const d = deps('https://github.com/acme/app', { GITHUB_TOKEN: TOKEN }, fetch);
  const status = await changeRequestStatus(await tmpRoot(), {}, d);
  assert.match(status.changeRequests.error, /redirecionamento HTTP 301 recusado/);
  const ci = await ciStatus(await tmpRoot(), { logs: true }, d);
  const download = calls.find((call) => call.url.includes('blob.core.windows.net'));
  assert.equal(download.headers, undefined, 'o download redirecionado não leva credencial');
  assert.equal(ci.ci.failed[0].untrusted, true);
  assert.doesNotMatch(ci.ci.failed[0].log, /ghp_|abc\.def/);
});

test('corpo de erro é redigido: token conhecido e formatos de token', async () => {
  const { fetch } = fakeFetch({ 'GET pulls': reply(401, { message: `bad ${TOKEN} ${GLPAT}` }) });
  const status = await changeRequestStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GITHUB_TOKEN: TOKEN }, fetch));
  assert.match(status.changeRequests.error, /HTTP 401/);
  assert.doesNotMatch(status.changeRequests.error, /ghp_|glpat-/);
  assert.equal(redact('x segredo-longo y', ['segredo-longo']), 'x [redacted] y');
});

test('repo com .. ou fora do formato é recusado', async () => {
  const ctx = await scmContext(await tmpRoot(), 'github', deps('', { GITHUB_TOKEN: TOKEN, NANO_GITHUB_REPO: '../../orgs/x' }, null));
  assert.equal(ctx.enabled, false);
});

test('create sem --provider fica local; scm.provider local desliga até a leitura', async () => {
  const { fetch, calls } = fakeFetch(pulls);
  const cr = await createChangeRequest(await tmpRoot(), undefined, { title: 't', from: 'a', to: 'b' }, deps('https://github.com/acme/app', { GITHUB_TOKEN: TOKEN }, fetch));
  assert.match(cr.file, /change-requests/);
  const off = await changeRequestStatus(await tmpRoot(null, 'scm:\n  provider: local\n'), {}, deps('https://github.com/acme/app', { GITHUB_TOKEN: TOKEN }, fetch));
  assert.equal(off.provider, 'local');
  assert.equal(calls.length, 0);
});

test('opt-in do usuário publica sem --provider e o receipt registra a publicação', async () => {
  const { fetch } = fakeFetch({ 'GET /pulls': [], 'POST /pulls': { number: 9, html_url: 'https://github.com/acme/app/pull/9', state: 'open', head: { ref: 'a' }, base: { ref: 'b' } } });
  const root = await tmpRoot();
  const env = { GITHUB_TOKEN: TOKEN, NANO_SCM_REMOTE_CHANGE_REQUESTS: '1' };
  const cr = await createChangeRequest(root, undefined, { title: 't', from: 'a', to: 'b', issue: 'ISSUE-1' }, deps('https://github.com/acme/app', env, fetch));
  assert.equal(cr.changeRequest.id, '9');
  const published = autonomyOf(await issueState(root, 'ISSUE-1')).published;
  assert.deepEqual(published.map((item) => [item.action, item.provider, item.number, item.reused]), [['open_pr', 'github', '9', false]]);
});
