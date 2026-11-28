import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTraceInput } from '../src/core/trace-input.js';

function base(provider, issue) {
  return { schemaVersion: '1.0', provider, requirements: [{ id: 'R1' }], milestones: [], issues: [issue], workflow: {} };
}

test('GitLab MR é normalizado como changeRequest', () => {
  const raw = base('gitlab', { iid: 10, requirements: ['R1'], labels: [{ name: 'feature' }], assignees: [{ username: 'ana' }], mrs: [{ iid: 4, source_branch: 'feat/x', target_branch: 'main', state: 'merged' }] });
  const issue = normalizeTraceInput(raw).issues[0];
  assert.equal(issue.id, '10');
  assert.deepEqual(issue.labels, ['feature']);
  assert.deepEqual(issue.assignees, ['ana']);
  assert.equal(issue.changeRequests[0].sourceBranch, 'feat/x');
  assert.equal(issue.changeRequests[0].state, 'merged');
});

test('GitHub PR fechado com merged true vira merged', () => {
  const raw = base('github', { number: 20, requirementIds: ['R1'], prs: [{ number: 8, head: { ref: 'fix/y' }, base: { ref: 'main' }, state: 'closed', merged: true }] });
  const change = normalizeTraceInput(raw).issues[0].changeRequests[0];
  assert.equal(change.id, '8');
  assert.equal(change.sourceBranch, 'fix/y');
  assert.equal(change.targetBranch, 'main');
  assert.equal(change.state, 'merged');
});

test('Bitbucket fulfilled é normalizado como merged', () => {
  const raw = base('bitbucket', { id: 30, requirementIds: ['R1'], pullRequests: [{ id: 9, source: { branch: { name: 'feat/z' } }, destination: { branch: { name: 'main' } }, state: 'FULFILLED' }] });
  const change = normalizeTraceInput(raw).issues[0].changeRequests[0];
  assert.equal(change.id, '9');
  assert.equal(change.sourceBranch, 'feat/z');
  assert.equal(change.targetBranch, 'main');
  assert.equal(change.state, 'merged');
});

test('GitLab opened é normalizado como open', () => {
  const raw = base('gitlab', { id: 40, requirementIds: ['R1'], mergeRequests: [{ iid: 4, source_branch: 'feat/g', target_branch: 'main', state: 'opened' }] });
  assert.equal(normalizeTraceInput(raw).issues[0].changeRequests[0].state, 'open');
});

test('Azure DevOps active/completed/abandoned e refs/heads normalizados', () => {
  const pr = (pullRequestId, status) => ({ pullRequestId, status, sourceRefName: 'refs/heads/feat/a', targetRefName: 'refs/heads/main' });
  const raw = base('azure', { id: 50, requirementIds: ['R1'], pullRequests: [pr(1, 'active'), pr(2, 'completed'), pr(3, 'abandoned')] });
  const changes = normalizeTraceInput(raw).issues[0].changeRequests;
  assert.deepEqual(changes.map((change) => [change.id, change.state]), [['1', 'open'], ['2', 'merged'], ['3', 'closed']]);
  assert.deepEqual([changes[0].sourceBranch, changes[0].targetBranch], ['feat/a', 'main']);
});
