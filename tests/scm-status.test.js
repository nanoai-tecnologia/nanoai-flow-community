import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { scmStatus } from '../src/core/scm-status.js';
import { ADAPTERS } from '../src/core/scm.js';
import { fakeFetch, tmpRoot, deps } from './scm-fakes.js';

// Contract of `nanoctl scm status --json` (read by the Claude Code mod).

const client = (data) => ({ get: async () => data });
const ghPull = (number, head) => ({ number, title: 't', html_url: `https://github.com/acme/app/pull/${number}`, state: 'open', head: { ref: head } });
const ghRun = (status, conclusion, created_at) => ({ status, conclusion, created_at, name: 'CI' });

async function traceRoot() {
  const root = await tmpRoot();
  await mkdir(path.join(root, '.nano'));
  await writeFile(path.join(root, '.nano', 'trace-input.json'), JSON.stringify({ requirements: [], issues: [{ id: 'ISSUE-9', changeRequests: [] }, { id: 'ISSUE-3', changeRequests: [{ id: '8' }] }] }));
  return root;
}

test('scm status: provedores, CRs ligados a issues, decisão de review e histórico de CI', async () => {
  const { fetch } = fakeFetch({
    'GET pulls?state=open': [ghPull(7, 'feat/ISSUE-9-x'), ghPull(8, 'outro')],
    'GET pulls?state=all': [],
    'GET /pulls/7/reviews': [
      { user: { login: 'ana' }, state: 'COMMENTED', submitted_at: '1' }, { user: { login: 'ana' }, state: 'CHANGES_REQUESTED', submitted_at: '2' },
      { user: { login: 'bot', type: 'Bot' }, state: 'APPROVED', submitted_at: '3' }, { user: { login: 'x' }, state: 'PENDING' }
    ],
    'GET /pulls/8/reviews': [{ user: { login: 'bia' }, state: 'APPROVED', submitted_at: '4' }],
    'GET /actions/runs': { workflow_runs: [ghRun('completed', 'success', 'b'), ghRun('completed', 'failure', 'a'), ghRun('queued', null, 'c')] }
  });
  const spawned = [];
  const cli = async (provider) => { spawned.push(provider); return 'segredo-cli'; };
  const env = { GH_TOKEN: 'segredo-env', GITLAB_TOKEN: 'segredo-gitlab' };
  const report = await scmStatus(await traceRoot(), {}, deps('https://github.com/acme/app', env, fetch, { cli }));
  assert.deepEqual(spawned, [], 'nenhum CLI para os outros provedores');
  assert.doesNotMatch(JSON.stringify(report), /segredo/);
  assert.deepEqual(report.providers.map((item) => [item.id, item.isProject, item.isReady, item.via]), [
    ['github', true, true, 'env'], ['gitlab', false, true, 'env'], ['bitbucket', false, false, null], ['azure', false, false, null]
  ]);
  assert.match(report.providers[2].hint, /NANO_BITBUCKET_TOKEN/);
  assert.ok(report.providers[0].fetchedAt);
  const [seven, eight] = report.changeRequests;
  assert.deepEqual([seven.number, seven.state, seven.head, seven.issueIds, seven.reviewDecision], [7, 'OPEN', 'feat/ISSUE-9-x', ['ISSUE-9'], 'CHANGES_REQUESTED']);
  assert.deepEqual(seven.reviews.map((item) => [item.author, item.state, item.isBot]), [['ana', 'COMMENTED', false], ['ana', 'CHANGES_REQUESTED', false], ['bot', 'APPROVED', true]]);
  assert.deepEqual([eight.issueIds, eight.reviewDecision], [['ISSUE-3'], 'APPROVED']);
  assert.deepEqual(Object.keys(report.ci), ['feat/x', 'feat/ISSUE-9-x', 'outro']);
  assert.deepEqual(report.ci['feat/x'].map((run) => [run.status, run.conclusion]), [['completed', 'success'], ['completed', 'failure'], ['in_progress', null]]);
});

test('scm status sem credencial: todos com hint, sem dados e sem erro', async () => {
  const report = await scmStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', {}, null));
  assert.deepEqual(report.providers.map((item) => item.isReady), [false, false, false, false]);
  assert.match(report.providers[0].hint, /gh auth login/);
  assert.deepEqual([report.changeRequests, report.ci, report.providers[0].error], [[], {}, null]);
});

test('scm status: erro do provedor fica no próprio provedor', async () => {
  const report = await scmStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GH_TOKEN: 't' }, fakeFetch().fetch));
  assert.match(report.providers[0].error, /HTTP 404/);
  assert.deepEqual(report.changeRequests, []);
});

test('scm status: issue pela chave no nome da branch quando não há trace-input', async () => {
  const { fetch } = fakeFetch({ 'GET pulls?state=open': [ghPull(1, 'fix/NANO-12-algo')], 'GET pulls?state=all': [], 'GET /pulls/1/reviews': [], 'GET /actions/runs': { workflow_runs: [] } });
  const report = await scmStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GH_TOKEN: 't' }, fetch));
  assert.deepEqual(report.changeRequests[0].issueIds, ['NANO-12']);
});

test('histórico de CI no mesmo vocabulário nos outros provedores', async () => {
  const gitlab = await ADAPTERS.gitlab.runs(client([{ status: 'failed', created_at: 'a', source: 'push' }, { status: 'running', created_at: 'b' }]), 'g/app', 'b');
  assert.deepEqual(gitlab.map((run) => [run.status, run.conclusion, run.workflow]), [['completed', 'failure', 'push'], ['in_progress', null, 'pipeline']]);
  const bitbucket = await ADAPTERS.bitbucket.runs(client({ values: [{ state: { name: 'COMPLETED', result: { name: 'STOPPED' } }, created_on: 'a' }, { state: { name: 'IN_PROGRESS' } }] }), 'ws/app', 'b');
  assert.deepEqual(bitbucket.map((run) => [run.status, run.conclusion]), [['completed', 'cancelled'], ['in_progress', null]]);
  const azure = await ADAPTERS.azure.runs(client({ value: [{ status: 'completed', result: 'succeeded', queueTime: 'a', definition: { name: 'CI' } }, { status: 'inProgress' }] }), { project: 'P', name: 'r' }, 'b');
  assert.deepEqual(azure.map((run) => [run.status, run.conclusion, run.workflow]), [['completed', 'success', 'CI'], ['in_progress', null, undefined]]);
});

test('reviews no mesmo vocabulário: aprovação GitLab, participantes Bitbucket e votos Azure', async () => {
  const gitlab = await ADAPTERS.gitlab.decisions(client({ approved_by: [{ user: { username: 'ana', bot: false } }] }), 'g/app', { id: '3' });
  assert.deepEqual(gitlab, [{ author: 'ana', state: 'APPROVED', submittedAt: null, isBot: false }]);
  const participants = [{ user: { display_name: 'A' }, state: 'changes_requested' }, { user: { display_name: 'B', type: 'app_user' }, approved: true, participated_on: 'x' }, { user: { display_name: 'C' } }];
  const bitbucket = await ADAPTERS.bitbucket.decisions(client({ participants }), 'ws/app', { id: '5' });
  assert.deepEqual(bitbucket.map((item) => [item.author, item.state, item.isBot]), [['A', 'CHANGES_REQUESTED', false], ['B', 'APPROVED', true]]);
  const votes = [{ displayName: 'Ana', vote: 10 }, { displayName: 'Bia', vote: -10 }, { displayName: 'Time', vote: 10, isContainer: true }, { displayName: 'Caio', vote: 0 }];
  const azure = await ADAPTERS.azure.decisions(client({ value: votes }), { project: 'P', name: 'r' }, { id: '1' });
  assert.deepEqual(azure.map((item) => [item.author, item.state]), [['Ana', 'APPROVED'], ['Bia', 'CHANGES_REQUESTED']]);
});
