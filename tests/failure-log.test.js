import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { signatureOf, recordFailures, priorFailures } from '../src/core/failure-log.js';
import { nextForCheck } from '../src/core/next.js';

// Spec 007, B8 (RF-B8-1..RF-B8-3): escalation by history.

const failing = (stdout, extra = {}) => ({
  name: 'commands:check', status: 'failed', failureClass: 'code', command: 'check',
  result: { ok: false, code: 1, stdout, stderr: '' }, ...extra
});
const tap = (line) => `not ok 1 - login rejeita senha vazia\n  AssertionError: expected 200 to equal 401\n    at C:\\repo\\src\\login.js:${line}:3\n`;

test('CA-B8-1: assinatura estável entre execuções com números e linhas diferentes', () => {
  const a = signatureOf(failing(tap(7)), 'C:\\repo');
  const b = signatureOf(failing(tap(19)), 'C:\\repo');
  assert.equal(a, b);
  assert.match(a, /^commands:check\|login rejeita senha vazia \| AssertionError: expected # to equal #$/);
});

test('CA-B8-1: infra, saída sem erro reconhecível e gate verde não geram assinatura', () => {
  assert.equal(signatureOf(failing('ENOSPC: no space left on device', { failureClass: 'infra' })), null);
  assert.equal(signatureOf(failing('1')), null);
  assert.equal(signatureOf({ ...failing(tap(1)), status: 'passed' }), null);
  assert.equal(signatureOf(null), null);
  assert.equal(signatureOf({ name: 'capability:accept', status: 'failed', message: 'genérico' }), null, 'gate sem saída e sem achado não casa nunca');
  const finding = signatureOf({ name: 'quality:no-debug-code', status: 'failed', findings: [{ file: 'src/a.js', line: 3, rule: 'console' }] });
  assert.equal(finding, 'quality:no-debug-code|src/a.js: console');
  assert.equal(signatureOf(failing('not ok 1 - só o nome')), 'commands:check|só o nome', 'sem linha de erro, o teste basta');
});

async function project() {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-failure-log-'));
  await mkdir(path.join(root, '.nano', 'receipts'), { recursive: true });
  return root;
}

const result = (stdout) => ({ status: 'failed', checks: [failing(stdout)], stateId: 'sha256:x' });
const receipt = (id, issue, status) => JSON.stringify({ receiptId: id, issue, status, createdAt: '2026-11-24T10:00:00.000Z' });

test('CA-B8-2: assinatura vista em issue terminada sem aceite dispara na primeira falha; aceita, em andamento e a própria não', async () => {
  const root = await project();
  for (const issue of ['I-FAILED', 'I-OK', 'I-OPEN', 'I-NOW']) await recordFailures(root, issue, result(tap(1)), {});
  await recordFailures(root, 'I-STREAK', result(tap(2)), { streak: { gate: 'commands:check', count: 3 } });
  await recordFailures(root, undefined, result(tap(1)), {});
  await recordFailures(root, 'I-PASS', { status: 'passed', checks: [] }, {});
  await writeFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), `${receipt('r1', 'I-FAILED', 'failed')}\n${receipt('r2', 'I-OK', 'failed')}\n${receipt('r3', 'I-OK', 'passed')}\n`);
  const lines = (await readFile(path.join(root, '.nano', 'state', 'failures.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines.length, 5, 'sem issue e sem falha não gravam');
  assert.deepEqual(lines.find((line) => line.issue === 'I-STREAK').streak, 3);
  assert.equal(lines[0].state, 'sha256:x');
  const prior = await priorFailures(root, { issue: 'I-NOW', result: result(tap(9)), escalateAfter: 3 });
  assert.deepEqual(prior.issues, ['I-FAILED', 'I-STREAK']);
  assert.equal(prior.gate, 'commands:check');
  const steps = nextForCheck(result(tap(9)), { issue: 'I-NOW', history: prior, failures: { gate: 'commands:check', count: 1, escalateAfter: 3 } });
  assert.equal(steps[0].tool, null);
  assert.match(steps[0].why, /^pare e escale: commands:check já falhou assim em I-FAILED, I-STREAK/);
  assert.equal(steps[0].model_hint, 'capable');
  assert.equal(await priorFailures(root, { issue: 'I-NOW', result: result('not ok 1 - outro teste\n  Error: outro') }), null, 'assinatura diferente não casa');
  assert.equal(await priorFailures(root, { issue: undefined, result: result(tap(1)) }), null);
  assert.deepEqual((await priorFailures(root, { issue: 'I-NOW', result: result(tap(1)), escalateAfter: 4 })).issues, ['I-FAILED'], 'com escalate_after 4 a sequência de 3 não conta');
});

test('CA-B8-2: sem log, ou log ilegível, nada dispara', async () => {
  const root = await project();
  assert.equal(await priorFailures(root, { issue: 'I-1', result: result(tap(1)) }), null);
  await mkdir(path.join(root, '.nano', 'state'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'state', 'failures.jsonl'), 'não é json\n');
  assert.equal(await priorFailures(root, { issue: 'I-1', result: result(tap(1)) }), null);
});
