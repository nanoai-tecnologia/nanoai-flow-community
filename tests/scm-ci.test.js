import test from 'node:test';
import assert from 'node:assert/strict';
import { withRemoteCi } from '../src/core/ci-remote.js';
import { repairPlan } from '../src/core/ci-repair.js';
import { renderCi } from '../src/core/ci.js';
import { ciStatus } from '../src/core/scm-read.js';
import { fakeFetch, tmpRoot, deps } from './scm-fakes.js';

const green = { status: 'passed', exitCode: 0, checks: [{ name: 'static', status: 'passed' }] };
const failingCi = () => fakeFetch({
  'GET /commits/abc123/check-runs': { check_runs: [{ id: 1, name: 'test', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/acme/app/runs/1' }] },
  'GET /actions/jobs/1/logs': 'not ok 1 - soma\n  at file:///home/runner/work/app/app/src/soma.js:3:5'
});

test('fora de rodada de CI o check não consulta o SCM', async () => {
  const { fetch, calls } = failingCi();
  assert.equal(await withRemoteCi(await tmpRoot(), green, {}, deps('https://github.com/acme/app', { GH_TOKEN: 'tok-ci-test-1' }, fetch)), green);
  assert.equal(calls.length, 0);
});

test('rodada de CI: job remoto falho vira gate com o log, e o reparo lê o job', async () => {
  const { fetch } = failingCi();
  const result = await withRemoteCi(await tmpRoot(), green, { ciRound: true }, deps('https://github.com/acme/app', { GH_TOKEN: 'tok-ci-test-1' }, fetch));
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.remoteCi, { provider: 'github', enabled: true, state: 'failed', sha: 'abc123' });
  const gate = result.checks.at(-1);
  assert.deepEqual([gate.name, gate.failureClass], ['ci:test', 'code']);
  const plan = repairPlan(gate, { root: '/local/app', changed: ['src/soma.js'], reaching: [] });
  assert.deepEqual([plan.eligible, plan.test, plan.at], [true, 'soma', 'src/soma.js:3']);
});

test('rodada de CI sem credencial reprova como infra e diz o que habilita', async () => {
  const result = await withRemoteCi(await tmpRoot(), green, { ciRound: true }, deps('https://github.com/acme/app', {}, null));
  assert.equal(result.status, 'failed');
  assert.equal(result.remoteCi.enabled, false);
  assert.deepEqual([result.checks.at(-1).name, result.checks.at(-1).failureClass], ['ci:remote', 'infra']);
  assert.match(result.checks.at(-1).message, /NANO_GITHUB_TOKEN/);
});

test('templates de CI instalam o engine publicado e rodam o check completo', () => {
  const expected = { 'github-actions': '.github/workflows/nano-ci.yml', 'gitlab-ci': '.gitlab-ci.yml', 'bitbucket-pipelines': 'bitbucket-pipelines.yml', 'azure-pipelines': 'azure-pipelines.yml' };
  for (const [provider, file] of Object.entries(expected)) {
    const { path, content } = renderCi(provider);
    assert.equal(path, file);
    assert.match(content, /npm install -g @nanoai-tecnologia\/nano-flow@\d+\.\d+\.\d+\n/);
    assert.match(content, /nanoctl check\n/);
    assert.doesNotMatch(content, /\|\| true|skip-project-commands|\.\/bin\/nanoctl/, provider);
  }
});

test('rodada de CI sem veredito remoto (erro ou nenhum job) nunca fica verde', async () => {
  const broken = await withRemoteCi(await tmpRoot(), green, { ciRound: true }, deps('https://github.com/acme/app', { GH_TOKEN: 'tok-ci-test-1' }, fakeFetch().fetch));
  assert.equal(broken.status, 'failed');
  assert.deepEqual([broken.checks.at(-1).name, broken.checks.at(-1).failureClass], ['ci:remote', 'infra']);
  const empty = fakeFetch({ 'GET /check-runs': { check_runs: [] } });
  const silent = await withRemoteCi(await tmpRoot(), green, { ciRound: true }, deps('https://github.com/acme/app', { GH_TOKEN: 'tok-ci-test-1' }, empty.fetch));
  assert.deepEqual([silent.status, silent.remoteCi.state], ['failed', 'unknown']);
});

test('check-runs do GitHub são paginados; lista truncada não é verde', async () => {
  const run = (id) => ({ id, name: `j${id}`, status: 'completed', conclusion: 'success' });
  const two = fakeFetch({ 'GET &page=1': { check_runs: Array.from({ length: 100 }, (_, i) => run(i)) }, 'GET &page=2': { check_runs: [run(100)] } });
  const full = await ciStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GH_TOKEN: 'tok-ci-test-1' }, two.fetch));
  assert.deepEqual([full.ci.jobs.length, full.ci.truncated, full.ci.state], [101, false, 'passed']);
  const endless = fakeFetch({ 'GET /check-runs': { check_runs: Array.from({ length: 100 }, (_, i) => run(i)) } });
  const cut = await ciStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GH_TOKEN: 'tok-ci-test-1' }, endless.fetch));
  assert.deepEqual([cut.ci.truncated, cut.ci.state], [true, 'unknown']);
});

test('azure: build do PR (refs/pull/N/merge) conta; sem build é unknown', async () => {
  const pr = { pullRequestId: 4, status: 'active', sourceRefName: 'refs/heads/feat/x', targetRefName: 'refs/heads/develop' };
  const { fetch, calls } = fakeFetch({
    'GET /pullrequests?': { value: [pr] },
    'GET refs%2Fpull%2F4%2Fmerge': { value: [{ id: 7, sourceVersion: 'merge-sha', triggerInfo: { 'pr.sourceSha': 'abc123' } }] },
    'GET refs%2Fheads': { value: [] },
    'GET /builds/7/timeline': { records: [{ id: 'j', type: 'Job', name: 'Build', state: 'completed', result: 'succeeded' }] }
  });
  const d = deps('https://org@dev.azure.com/org/P/_git/repo', { NANO_AZURE_DEVOPS_PAT: 'pat' }, fetch);
  assert.equal((await ciStatus(await tmpRoot(), {}, d)).ci.state, 'passed');
  assert.ok(calls.some((call) => call.url.includes('refs%2Fpull%2F4%2Fmerge')));
  const none = fakeFetch({ 'GET /pullrequests?': { value: [] }, 'GET /build/builds?': { value: [] } });
  assert.equal((await ciStatus(await tmpRoot(), {}, { ...d, fetch: none.fetch })).ci.state, 'unknown');
});
