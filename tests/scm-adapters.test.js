import test from 'node:test';
import assert from 'node:assert/strict';
import { createChangeRequest } from '../src/core/scm.js';
import { ciStatus, reviewComments, changeRequestStatus } from '../src/core/scm-read.js';
import { azureRepo } from '../src/core/scm-azure.js';
import { parseRemote } from '../src/core/scm-resolve.js';
import { fakeFetch, tmpRoot, deps } from './scm-fakes.js';

const input = { title: 'Feat X', from: 'feat/x', to: 'develop', body: 'b' };
const ghPull = (state, extra = {}) => ({ number: 7, title: 'Feat X', html_url: 'https://github.com/acme/app/pull/7', state, head: { ref: 'feat/x', sha: 'abc123' }, base: { ref: 'develop' }, ...extra });

test('github: create idempotente reusa o PR aberto da branch', async () => {
  const { fetch, calls } = fakeFetch({ 'GET /repos/acme/app/pulls': [ghPull('open')] });
  const cr = await createChangeRequest(await tmpRoot(), 'github', input, deps('git@github.com:acme/app.git', { GH_TOKEN: 't' }, fetch));
  assert.equal(cr.reused, true);
  assert.equal(cr.changeRequest.id, '7');
  assert.match(calls[0].url, /head=acme%3Afeat%2Fx/);
  assert.ok(!calls.some((call) => call.method === 'POST'));
});

test('github: aberto para outro destino é erro, não reuso', async () => {
  const { fetch, calls } = fakeFetch({ 'GET /repos/acme/app/pulls': [ghPull('open', { base: { ref: 'main' } })] });
  const root = await tmpRoot();
  await assert.rejects(() => createChangeRequest(root, 'github', input, deps('git@github.com:acme/app.git', { GH_TOKEN: 't' }, fetch)), /já aberto para main, não develop/);
  assert.ok(!calls.some((call) => call.method === 'POST'));
});

test('github: sem PR aberto, POST com head/base; GHES pela URL do usuário', async () => {
  const { fetch, calls } = fakeFetch({ 'GET /pulls': [ghPull('closed', { merged_at: '2026-01-01' })], 'POST /repos/acme/app/pulls': ghPull('open') });
  const env = { GH_TOKEN: 't', NANO_GITHUB_API_URL: 'https://ghe.acme.com/api/v3' };
  const cr = await createChangeRequest(await tmpRoot(), 'github', input, deps('https://ghe.acme.com/acme/app', env, fetch));
  assert.equal(cr.reused, false);
  assert.ok(calls[0].url.startsWith('https://ghe.acme.com/api/v3/repos/acme/app/pulls'));
  assert.deepEqual(calls[1].body, { title: 'Feat X', head: 'feat/x', base: 'develop', body: 'b' });
});

test('gitlab: opened vira open, self-managed na allowlist do usuário, pipeline e discussões', async () => {
  const { fetch, calls } = fakeFetch({
    'GET /merge_requests?': [{ iid: 3, title: 't', state: 'opened', source_branch: 'feat/x', target_branch: 'develop', sha: 'abc123' }],
    'GET /pipelines?sha=abc123': [{ id: 11 }],
    'GET /pipelines/11/jobs': [{ id: 21, name: 'unit', status: 'failed' }, { id: 22, name: 'opt', status: 'failed', allow_failure: true }],
    'GET /jobs/21/trace': 'linha 1\nnot ok 1 - quebra',
    'GET /merge_requests/3/discussions': [{ id: 'd1', notes: [{ id: 1, body: 'x', author: { username: 'ana' }, resolvable: true, resolved: true, position: { new_path: 'a.js', new_line: 4 } }, { id: 2, body: 'sys', system: true }] }]
  });
  const d = deps('git@gitlab.acme.com:grupo/app.git', { GITLAB_TOKEN: 'tok-gitlab-test', NANO_GITLAB_URL: 'https://gitlab.acme.com' }, fetch);
  const status = await changeRequestStatus(await tmpRoot(), {}, d);
  assert.equal(status.changeRequests[0].state, 'open');
  assert.ok(calls[0].url.startsWith('https://gitlab.acme.com/api/v4/projects/grupo%2Fapp/merge_requests'));
  const ci = await ciStatus(await tmpRoot(), { logs: true }, d);
  assert.deepEqual(ci.ci.failed.map((job) => [job.name, job.log]), [['unit', 'linha 1\nnot ok 1 - quebra']]);
  const review = await reviewComments(await tmpRoot(), {}, d);
  assert.deepEqual([review.review.threads.length, review.review.openThreads, review.review.threads[0].comments.length], [1, 0, 1]);
});

test('bitbucket: app password em Basic, filtro q, statuses e comentários', async () => {
  const { fetch, calls } = fakeFetch({
    'GET /repositories/ws/app/pullrequests?': { values: [{ id: 5, title: 't', state: 'DECLINED', source: { branch: { name: 'feat/x' } }, destination: { branch: { name: 'develop' } } }] },
    'POST /repositories/ws/app/pullrequests': { id: 6, title: 'Feat X', state: 'OPEN', source: { branch: { name: 'feat/x' } }, destination: { branch: { name: 'develop' } } },
    'GET /commit/abc123/statuses': { values: [{ key: 'k', name: 'build', state: 'INPROGRESS' }] }
  });
  const d = deps('git@bitbucket.org:ws/app.git', { NANO_BITBUCKET_USERNAME: 'u', NANO_BITBUCKET_APP_PASSWORD: 'p' }, fetch);
  const cr = await createChangeRequest(await tmpRoot(), 'bitbucket', input, d);
  assert.equal(calls[0].headers.authorization, `Basic ${Buffer.from('u:p').toString('base64')}`);
  assert.match(decodeURIComponent(calls[0].url), /q=source\.branch\.name="feat\/x"/);
  assert.deepEqual([cr.reused, cr.changeRequest.state, calls[1].body.destination.branch.name], [false, 'open', 'develop']);
  assert.equal((await ciStatus(await tmpRoot(), {}, d)).ci.state, 'pending');
});

test('azure: repositório pelo remote em dev.azure.com, ssh e visualstudio.com', () => {
  assert.deepEqual(azureRepo(parseRemote('https://org@dev.azure.com/org/Proj/_git/repo')), { org: 'org', project: 'Proj', name: 'repo' });
  assert.deepEqual(azureRepo(parseRemote('git@ssh.dev.azure.com:v3/org/Proj/repo')), { org: 'org', project: 'Proj', name: 'repo' });
  assert.deepEqual(azureRepo(parseRemote('https://org.visualstudio.com/DefaultCollection/Proj/_git/repo')), { org: 'org', project: 'Proj', name: 'repo' });
});

test('azure: active/completed/abandoned, create com refs, build + timeline e threads', async () => {
  const pr = (id, status) => ({ pullRequestId: id, title: 't', status, sourceRefName: 'refs/heads/feat/x', targetRefName: 'refs/heads/develop' });
  const { fetch, calls } = fakeFetch({
    'GET /pullrequests?searchCriteria.status=all': { value: [pr(1, 'completed'), pr(2, 'abandoned')] },
    'POST /pullrequests?': pr(3, 'active'),
    'GET /_apis/build/builds?': { value: [{ id: 9, sourceVersion: 'abc123', repository: { name: 'repo' } }] },
    'GET /builds/9/timeline': { records: [{ id: 'j1', type: 'Job', name: 'Build', state: 'completed', result: 'failed', log: { url: 'https://dev.azure.com/org/Proj/_apis/build/builds/9/logs/4' } }, { type: 'Task' }] },
    'GET /logs/4': 'erro em src/a.js:3',
    'GET /pullRequests/3/threads': { value: [{ id: 1, status: 'active', threadContext: { filePath: '/a.js', rightFileStart: { line: 3 } }, comments: [{ id: 1, content: 'veja', author: { displayName: 'Ana' } }, { id: 2, commentType: 'system', content: 'x' }] }] }
  });
  const d = deps('https://org@dev.azure.com/org/Proj/_git/repo', { NANO_AZURE_DEVOPS_PAT: 'pat' }, fetch);
  const status = await changeRequestStatus(await tmpRoot(), {}, d);
  assert.deepEqual(status.changeRequests.map((item) => [item.state, item.sourceBranch]), [['merged', 'feat/x'], ['closed', 'feat/x']]);
  const cr = await createChangeRequest(await tmpRoot(), 'azure', input, d);
  assert.deepEqual([cr.changeRequest.state, calls.at(-1).body.sourceRefName, calls.at(-1).body.targetRefName], ['open', 'refs/heads/feat/x', 'refs/heads/develop']);
  assert.ok(calls.at(-1).url.startsWith('https://dev.azure.com/org/Proj/_apis/git/repositories/repo/pullrequests'));
  const ci = await ciStatus(await tmpRoot(), { logs: true }, d);
  assert.deepEqual(ci.ci.failed.map((job) => [job.name, job.log]), [['Build', 'erro em src/a.js:3']]);
  const review = await reviewComments(await tmpRoot(), { id: '3' }, d);
  assert.deepEqual([review.review.openThreads, review.review.threads[0].path, review.review.threads[0].comments.length], [1, '/a.js', 1]);
});

test('leitura com erro HTTP vira { error } em vez de exceção', async () => {
  const report = await ciStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GH_TOKEN: 't' }, fakeFetch().fetch));
  assert.equal(report.enabled, true);
  assert.match(report.ci.error, /HTTP 404/);
});
