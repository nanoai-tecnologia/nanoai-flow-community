import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { start } from '../src/core/start.js';
import { DEFAULT_RULES } from '../src/core/emitters.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-start-'));

function issue(overrides = {}) {
  return {
    id: 'ISSUE-1',
    title: 'Login com OTP',
    state: 'open',
    column: 'Ready',
    milestone: 'M1',
    labels: ['feat'],
    requirementIds: ['REQ-1'],
    acceptanceCriteria: [{ id: 'CA-1', text: 'valida OTP', checked: false, testCommandRef: 'test' }],
    ...overrides
  };
}

function input(issueOverrides = {}, workflow = {}) {
  return {
    schemaVersion: '1.0',
    requirements: [{ id: 'REQ-1', text: 'Autenticação' }],
    milestones: [{ id: 'M1', title: 'MVP', issueIds: ['ISSUE-1'] }],
    issues: [issue(issueOverrides)],
    workflow: { sequence: ['Backlog', 'Refining', 'Ready', 'Doing', 'Done'], doingStates: ['doing'], ...workflow }
  };
}

async function run(root, issueOverrides = {}, workflow = {}, options = {}) {
  return start(root, { input: input(issueOverrides, workflow), issueId: 'ISSUE-1', write: false, ...options });
}

test('issue pronta: ready=true, sem blocker, e emite o protocolo de início', async () => {
  const result = await run(await dir());
  assert.equal(result.ready, true);
  assert.equal(result.status, 'passed');
  assert.deepEqual(result.gaps.filter((g) => g.severity === 'blocker'), []);
  assert.match(result.protocol, /Doing/);
  assert.match(result.protocol, /ISSUE-1/);
});

test('sem critério de aceite: blocker — não dá pra provar entrega depois', async () => {
  const result = await run(await dir(), { acceptanceCriteria: [] });
  assert.equal(result.ready, false);
  assert.equal(result.status, 'failed');
  assert.ok(result.gaps.some((g) => g.kind === 'no-criteria' && g.severity === 'blocker'));
});

test('issue ainda em refinamento: blocker', async () => {
  const result = await run(await dir(), { column: 'Refining' });
  assert.equal(result.ready, false);
  assert.ok(result.gaps.some((g) => g.kind === 'still-refining' && g.severity === 'blocker'));
});

test('sem label e sem milestone: avisos, não bloqueiam', async () => {
  const result = await run(await dir(), { labels: [], milestone: null });
  assert.equal(result.ready, true);
  const kinds = result.gaps.map((g) => g.kind);
  assert.ok(kinds.includes('no-label'));
  assert.ok(kinds.includes('no-milestone'));
  assert.ok(result.gaps.every((g) => g.severity !== 'blocker'));
});

test('issue órfã (sem requisito): aviso', async () => {
  const result = await run(await dir(), { requirementIds: [] });
  assert.ok(result.gaps.some((g) => g.kind === 'orphan'));
  assert.equal(result.ready, true);
});

test('já em andamento: info, e não manda mover de novo', async () => {
  const result = await run(await dir(), { column: 'Doing' });
  assert.equal(result.ready, true);
  assert.ok(result.gaps.some((g) => g.kind === 'already-started' && g.severity === 'info'));
  assert.doesNotMatch(result.protocol, /mova/i);
});

test('issue fechada não pode ser iniciada: blocker', async () => {
  const result = await run(await dir(), { state: 'closed' }, { doneStates: ['closed'] });
  assert.equal(result.ready, false);
  assert.ok(result.gaps.some((g) => g.kind === 'already-done' && g.severity === 'blocker'));
});

test('issue inexistente é erro operacional, não gate reprovado', async () => {
  const root = await dir();
  await assert.rejects(() => start(root, { input: input(), issueId: 'NAO-EXISTE', write: false }), /NAO-EXISTE/);
});

test('write=true grava START.json e START.md', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  const result = await start(root, { input: input(), issueId: 'ISSUE-1', write: true });
  assert.ok(result.files.length >= 2);
  const json = JSON.parse(await readFile(path.join(root, 'START.json'), 'utf8'));
  assert.equal(json.capability, 'start');
  assert.equal(json.schemaVersion, '1.0');
  assert.match(await readFile(path.join(root, 'START.md'), 'utf8'), /ISSUE-1/);
});

test('sem trace-input configurado: skipped, não falha o check', async () => {
  const result = await start(await dir(), { issueId: 'ISSUE-1', write: false, optional: true });
  assert.equal(result.status, 'skipped');
  assert.equal(result.configured, false);
});

test('as regras emitidas mandam rodar o gate de entrada antes de codar', () => {
  assert.match(DEFAULT_RULES, /nano_start/);
});
