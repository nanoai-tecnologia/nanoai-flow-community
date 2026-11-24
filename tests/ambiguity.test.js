import test from 'node:test';
import assert from 'node:assert/strict';
import { startFlow, receiptFlow } from '../src/core/flow.js';
import { start } from '../src/core/start.js';
import { flowProject, readyIssue, traceInput, put } from './flow-fixture.js';

// Spec 007, B6: DoR with ambiguity detection and batched questions
// (CA-B6-1..CA-B6-4 of wave-b/B-entrada.md). CA-B6-5 is the spec 005 CA-05
// chain in mcp.test.js, unchanged.

const ISSUE = 'ISSUE-1';
const ids = (questions, blocking) => questions.filter((item) => item.blocking === blocking).map((item) => item.id).sort();

async function project(overrides = {}) {
  return flowProject({ issue: readyIssue(overrides), git: false });
}

test('CA-B6-1: critério vago sem âncora, critério vazio e conflito com ADR saem num lote único e bloqueiam', async () => {
  const root = await project({
    title: 'Substituir Postgres por Mongo no banco de pedidos',
    acceptanceCriteria: [{ id: 'CA-1', text: 'melhorar a performance da listagem', checked: false }, { id: 'CA-2', checked: false }]
  });
  await put(root, 'docs/adr/0003-usar-postgres-como-banco.md', '# Usar Postgres como banco de pedidos\n\n## Decisão\n\nPostgres.\n');
  await put(root, 'docs/adr/0004-cache.md', '# Cache local\n\nStatus: rejeitada\n');
  const report = await startFlow(root, { issueId: ISSUE, detail: 'full' });
  assert.deepEqual(ids(report.questions, true), ['adr-conflict:0003', 'criterion-empty:CA-2', 'criterion-vague:CA-1']);
  assert.equal(report.ready, false);
  const gap = report.gaps.find((item) => item.kind === 'ambiguous');
  assert.equal(gap.severity, 'blocker');
  assert.equal(report.next.length, 1, 'um passo só: o lote inteiro vai junto');
  assert.equal(report.next[0].tool, null);
  assert.match(report.next[0].why, /ambígua: 3 pergunta/);
  assert.match(report.next[0].fix[0], /answers/);
  assert.equal(report.integrity, undefined, 'issue não pronta não grava snapshot');
});

test('CA-B6-1: termo vago com âncora verificável vira aviso, não bloqueio', async () => {
  const root = await project({ files: ['src/app.js'], acceptanceCriteria: [{ id: 'CA-1', text: 'listagem rápida: p95 abaixo de 200 ms', testCommandRef: 'check' }] });
  const report = await start(root, { issueId: ISSUE, write: false });
  assert.deepEqual(ids(report.questions, false), ['criterion-vague:CA-1']);
  assert.equal(report.ready, true);
});

test('CA-B6-2: sem testCommandRef e sem escopo viram avisos que não bloqueiam (issue de exemplo do CA-05)', async () => {
  const root = await flowProject({ git: false });
  const report = await startFlow(root, { issueId: ISSUE });
  assert.deepEqual(ids(report.questions, false), ['criterion-unverifiable:CA-1', 'scope-missing']);
  assert.deepEqual(ids(report.questions, true), []);
  assert.equal(report.ready, true);
  assert.equal(report.next[0].tool, 'nano_run_check');
});

test('CA-B6-2: ADR citada que não existe é aviso', async () => {
  const root = await project({ title: 'Seguir a ADR 0042 no login' });
  const report = await start(root, { issueId: ISSUE, write: false });
  assert.ok(report.questions.some((item) => item.id === 'adr-unknown:0042' && !item.blocking));
});

test('CA-B6-3: answers no trace-input limpa as perguntas no segundo start', async () => {
  const issue = readyIssue({ acceptanceCriteria: [{ id: 'CA-1', text: 'otimizar a busca', checked: false }] });
  const root = await flowProject({ issue, git: false });
  const first = await startFlow(root, { issueId: ISSUE });
  assert.equal(first.ready, false);
  const answers = { 'criterion-vague:CA-1': 'busca em até 300 ms no p95', 'scope-missing': 'src/app.js' };
  await put(root, '.nano/trace-input.json', JSON.stringify(traceInput({ ...issue, answers })));
  const second = await startFlow(root, { issueId: ISSUE });
  assert.equal(second.ready, true);
  assert.deepEqual(second.answered.sort(), ['criterion-vague:CA-1', 'scope-missing']);
  assert.deepEqual(second.questions.map((item) => item.id), ['criterion-unverifiable:CA-1']);
});

test('CA-B6-4: o receipt registra as perguntas da issue em autonomy.questions', async () => {
  const root = await project({ acceptanceCriteria: [{ id: 'CA-1', text: 'fluxo adequado', checked: false }] });
  await startFlow(root, { issueId: ISSUE });
  await startFlow(root, { issueId: ISSUE });
  const { summary } = await receiptFlow(root, { issue: ISSUE, skipProjectCommands: true });
  assert.deepEqual(summary.autonomy.questions, { blocking: 1, advisory: 2 }, 'ids distintos, não por start');
});

test('RF-B6-5: faixa trivial não calcula perguntas', async () => {
  const root = await project({ acceptanceCriteria: [{ id: 'CA-1', text: 'melhorar' }] });
  const report = await start(root, { issueId: ISSUE, write: false, tier: 'trivial' });
  assert.deepEqual(report.questions, []);
  assert.equal(report.ready, true);
});
