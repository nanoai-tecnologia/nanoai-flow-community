import test from 'node:test';
import assert from 'node:assert/strict';
import { scmStatus } from '../src/core/scm-status.js';
import { fakeFetch, tmpRoot, deps, reply } from './scm-fakes.js';

// Open issues and milestones in `scm status --json` (read only, first page).

const base = {
  'GET /pulls': [], 'GET /merge_requests?': [], 'GET /pullrequests?': { values: [], value: [] },
  'GET /actions/runs': { workflow_runs: [] }, 'GET /pipelines?ref=': [], 'GET /pipelines/?': { values: [] }, 'GET /build/builds?': { value: [] }
};
const shape = (item) => [item.provider, item.number ?? item.id, item.title, item.state];

test('github: issues abertas sem PRs e milestones', async () => {
  const report = await scmStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GH_TOKEN: 't' }, fakeFetch({
    ...base,
    'GET /issues?state=open': [
      { number: 3, title: 'Bug', html_url: 'u3', labels: [{ name: 'bug' }], milestone: { title: 'M1' }, assignees: [{ login: 'ana' }] },
      { number: 4, title: 'PR', pull_request: {} }
    ],
    'GET /milestones?state=open': [{ number: 1, title: 'M1', due_on: '2026-12-01', open_issues: 2, closed_issues: 5 }]
  }).fetch));
  assert.deepEqual(report.issues, [{ provider: 'github', number: 3, title: 'Bug', url: 'u3', state: 'OPEN', labels: ['bug'], milestone: 'M1', assignees: ['ana'], untrusted: true }]);
  assert.deepEqual(report.milestones, [{ provider: 'github', number: 1, title: 'M1', state: 'OPEN', dueOn: '2026-12-01', openIssues: 2, closedIssues: 5, untrusted: true }]);
  assert.deepEqual([report.truncated, report.boardHint], [{ issues: false, milestones: false }, null]);
});

test('gitlab: issues opened e milestones active; página cheia marca truncated', async () => {
  const many = Array.from({ length: 100 }, (_, i) => ({ iid: i, title: `I${i}`, labels: ['x'], assignees: [] }));
  const env = { GITLAB_TOKEN: 't' };
  const report = await scmStatus(await tmpRoot(), {}, deps('https://gitlab.com/g/app', env, fakeFetch({
    ...base, 'GET /issues?state=opened': many, 'GET /milestones?state=active': [{ iid: 2, title: 'Sprint', due_date: '2026-12-10' }]
  }).fetch));
  assert.deepEqual(shape(report.issues[0]), ['gitlab', 0, 'I0', 'OPEN']);
  assert.deepEqual(report.truncated, { issues: true, milestones: false });
  assert.deepEqual(report.milestones[0], { provider: 'gitlab', number: 2, title: 'Sprint', state: 'OPEN', dueOn: '2026-12-10', openIssues: null, closedIssues: null, untrusted: true });
});

test('bitbucket: tracker desligado devolve vazio com hint', async () => {
  const report = await scmStatus(await tmpRoot(), {}, deps('git@bitbucket.org:ws/app.git', { BITBUCKET_TOKEN: 't' }, fakeFetch({
    ...base, 'GET /issues': reply(404, { error: { message: 'no tracker' } }), 'GET /milestones': reply(404, {})
  }).fetch));
  assert.deepEqual([report.issues, report.milestones], [[], []]);
  assert.match(report.boardHint, /issue tracker do Bitbucket desligado/);
});

test('bitbucket: tracker ligado lista issues new/open', async () => {
  const report = await scmStatus(await tmpRoot(), {}, deps('git@bitbucket.org:ws/app.git', { BITBUCKET_TOKEN: 't' }, fakeFetch({
    ...base,
    'GET /issues': { values: [{ id: 8, title: 'T', kind: 'bug', priority: 'major', assignee: { display_name: 'Ana' }, milestone: { name: 'v1' } }], next: 'x' },
    'GET /milestones': { values: [{ id: 1, name: 'v1' }] }
  }).fetch));
  assert.deepEqual([report.issues[0].labels, report.issues[0].assignees, report.truncated.issues], [['bug', 'major'], ['Ana'], true]);
  assert.deepEqual(shape(report.milestones[0]), ['bitbucket', 1, 'v1', 'OPEN']);
});

test('azure: work items abertos por WIQL e iterações atuais/futuras', async () => {
  const { fetch, calls } = fakeFetch({
    ...base,
    'POST /_apis/wit/wiql': { workItems: [{ id: 11 }, { id: 12 }] },
    'GET /_apis/wit/workitems?ids=11,12': { value: [{ id: 11, fields: { 'System.Title': 'WI', 'System.Tags': 'a; b', 'System.IterationPath': 'P\\S1', 'System.AssignedTo': { displayName: 'Ana' } }, _links: { html: { href: 'w11' } } }] },
    'GET /teamsettings/iterations': { value: [{ id: 'i1', name: 'S1', attributes: { timeFrame: 'current', finishDate: '2026-12-05' } }, { id: 'i0', name: 'S0', attributes: { timeFrame: 'past' } }] }
  });
  const report = await scmStatus(await tmpRoot(), {}, deps('https://org@dev.azure.com/org/P/_git/repo', { NANO_AZURE_DEVOPS_PAT: 'pat' }, fetch));
  assert.deepEqual(report.issues[0], { provider: 'azure', number: 11, title: 'WI', url: 'w11', state: 'OPEN', labels: ['a', 'b'], milestone: 'P\\S1', assignees: ['Ana'], untrusted: true });
  assert.deepEqual(report.milestones.map(shape), [['azure', 'i1', 'S1', 'OPEN']]);
  assert.ok(calls.every((call) => new URL(call.url).host === 'dev.azure.com'));
});

test('quadro indisponível não derruba PRs e CI', async () => {
  const report = await scmStatus(await tmpRoot(), {}, deps('https://github.com/acme/app', { GH_TOKEN: 't' }, fakeFetch({ ...base, 'GET /actions/runs': { workflow_runs: [] } }).fetch));
  assert.equal(report.providers[0].error, null);
  assert.match(report.boardHint, /quadro indisponível: github: HTTP 404/);
  assert.deepEqual([report.issues, report.milestones], [[], []]);
});
