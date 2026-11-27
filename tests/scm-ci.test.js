import test from 'node:test';
import assert from 'node:assert/strict';
import { withRemoteCi } from '../src/core/ci-remote.js';
import { repairPlan } from '../src/core/ci-repair.js';
import { renderCi } from '../src/core/ci.js';
import { fakeFetch, tmpRoot, deps } from './scm-fakes.js';

const green = { status: 'passed', exitCode: 0, checks: [{ name: 'static', status: 'passed' }] };
const failingCi = () => fakeFetch({
  'GET /commits/abc123/check-runs': { check_runs: [{ id: 1, name: 'test', status: 'completed', conclusion: 'failure', html_url: 'https://github.com/acme/app/runs/1' }] },
  'GET /actions/jobs/1/logs': 'not ok 1 - soma\n  at file:///home/runner/work/app/app/src/soma.js:3:5'
});

test('fora de rodada de CI o check não consulta o SCM', async () => {
  const { fetch, calls } = failingCi();
  assert.equal(await withRemoteCi(await tmpRoot(), green, {}, deps('https://github.com/acme/app', { GH_TOKEN: 't' }, fetch)), green);
  assert.equal(calls.length, 0);
});

test('rodada de CI: job remoto falho vira gate com o log, e o reparo lê o job', async () => {
  const { fetch } = failingCi();
  const result = await withRemoteCi(await tmpRoot(), green, { ciRound: true }, deps('https://github.com/acme/app', { GH_TOKEN: 't' }, fetch));
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.remoteCi, { provider: 'github', enabled: true, state: 'failed', sha: 'abc123' });
  const gate = result.checks.at(-1);
  assert.deepEqual([gate.name, gate.failureClass], ['ci:test', 'code']);
  const plan = repairPlan(gate, { root: '/local/app', changed: ['src/soma.js'], reaching: [] });
  assert.deepEqual([plan.eligible, plan.test, plan.at], [true, 'soma', 'src/soma.js:3']);
});

test('rodada de CI sem credencial mantém o resultado e diz o que habilita', async () => {
  const result = await withRemoteCi(await tmpRoot(), green, { ciRound: true }, deps('https://github.com/acme/app', {}, null));
  assert.equal(result.status, 'passed');
  assert.equal(result.remoteCi.enabled, false);
  assert.match(result.remoteCi.hint, /NANO_GITHUB_TOKEN/);
});

test('templates de CI instalam o engine publicado e rodam o check completo', () => {
  const expected = { 'github-actions': '.github/workflows/nano-ci.yml', 'gitlab-ci': '.gitlab-ci.yml', 'bitbucket-pipelines': 'bitbucket-pipelines.yml', 'azure-pipelines': 'azure-pipelines.yml' };
  for (const [provider, file] of Object.entries(expected)) {
    const { path, content } = renderCi(provider);
    assert.equal(path, file);
    assert.match(content, /npm install -g @nanoai-tecnologia\/nano-flow\n/);
    assert.match(content, /nanoctl check\n/);
    assert.doesNotMatch(content, /\|\| true|skip-project-commands|\.\/bin\/nanoctl/, provider);
  }
});
