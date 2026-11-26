import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { checkFlow, acceptFlow } from '../src/core/flow.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// Spec 007, eval follow-up (1.9.3 eval, T1): the issue `state` is the card
// status, like the column. Changing it after a green check keeps the check
// valid, but every status rule of accept runs on the current trace-input, and
// accept re-runs the trace when only marks moved.

const ISSUE = 'ISSUE-1';
const stale = (report) => report.gaps.some((gap) => gap.kind === 'verification:state');
const spec = 'specs/001-x/acceptance-criteria.md';
const traceFile = (root) => path.join(root, '.nano/trace-input.json');

async function checkedProject() {
  const root = await flowProject();
  await put(root, spec, '# Critérios\n\n- [ ] CA-1: texto ajustado\n');
  commitAll(root, 'spec');
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  return root;
}

async function markCriteria(root) {
  await put(root, spec, '# Critérios\n\n- [x] CA-1: texto ajustado\n');
  await put(root, '.nano/trace-input.json', (await readFile(traceFile(root), 'utf8')).replace('"checked":false', '"checked":true'));
}

async function editIssue(root, change) {
  const input = JSON.parse(await readFile(traceFile(root), 'utf8'));
  change(input.issues[0], input);
  await put(root, '.nano/trace-input.json', JSON.stringify(input));
}

const moveCard = (issue) => {
  issue.column = 'Doing';
  issue.columnHistory = ['Ready', 'Doing'];
  issue.assignees = ['agent'];
};

const acceptKinds = async (root) => (await acceptFlow(root, { issue: ISSUE, write: false })).gaps.map((item) => item.kind);

test('status do card (state) junto da coluna depois do check não vence o accept', async () => {
  const root = await checkedProject();
  await markCriteria(root);
  await editIssue(root, (issue) => { moveCard(issue); issue.state = 'doing'; });
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(stale(report), false);
  const kinds = report.gaps.map((item) => item.kind);
  for (const kind of ['started-not-in-doing', 'stale-column', 'closed-with-pending', 'started-without-assignee']) assert.ok(!kinds.includes(kind), `${kind} não se aplica a um card em andamento: ${kinds}`);
});

test('status fechado com critério pendente: o accept reprova', async () => {
  const root = await checkedProject();
  await editIssue(root, (issue) => { issue.state = 'closed'; });
  const kinds = await acceptKinds(root);
  assert.ok(kinds.includes('closed-with-pending'), `fechar com critério pendente reprova: ${kinds}`);
});

test('status fechado com o card fora de uma coluna final: o accept reprova', async () => {
  const root = await checkedProject();
  await markCriteria(root);
  await editIssue(root, (issue) => { moveCard(issue); issue.state = 'closed'; });
  const kinds = await acceptKinds(root);
  assert.ok(kinds.includes('stale-column'), `issue fechada em Doing reprova: ${kinds}`);
});

test('status fechado sem change request: o accept reprova', async () => {
  const root = await checkedProject();
  await markCriteria(root);
  await editIssue(root, (issue) => { moveCard(issue); issue.column = 'Done'; issue.state = 'closed'; });
  const kinds = await acceptKinds(root);
  assert.ok(kinds.includes('closed-without-change-request'), `issue fechada sem change request reprova: ${kinds}`);
});

test('status reaberto com a milestone fechada: o accept roda o trace de novo e acusa', async () => {
  const root = await flowProject();
  await editIssue(root, (issue, input) => {
    input.milestones[0].state = 'closed';
    Object.assign(issue, {
      state: 'done', column: 'Done', assignees: ['agent'],
      changeRequests: [{ id: 'CR-1', state: 'merged' }],
      acceptanceCriteria: [{ id: 'CA-1', text: 'texto ajustado', checked: true, testCommandRef: 'check' }]
    });
  });
  commitAll(root, 'fecha');
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  assert.deepEqual((await acceptFlow(root, { issue: ISSUE, write: false })).gaps, [], 'issue e milestone fechadas aceitam');
  await editIssue(root, (issue) => { issue.state = 'doing'; issue.column = 'Doing'; });
  const gap = (await acceptFlow(root, { issue: ISSUE, write: false })).gaps.find((item) => item.kind === 'verification:state');
  assert.ok(gap, 'reabrir a issue de uma milestone fechada reprova no trace');
  assert.ok(gap.evidence.trace.some((item) => item.kind === 'milestone-incomplete'), JSON.stringify(gap.evidence));
});
