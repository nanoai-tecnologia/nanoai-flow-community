import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { tail, truncateOutputs, renderDecisions, receiptLine } from '../src/core/receipt-format.js';
import { generateReceipt } from '../src/core/receipt.js';
import { treeState } from '../src/core/tree-state.js';

// generateReceipt records the check it is handed, so these tests hand it one:
// running the real check would tie the receipt format to every gate.
const GREEN = { status: 'passed', projectCommandsRun: false, capabilities: {}, checks: [] };
import { migrateReceipts, readReceipts, latestReceipt, appendReceiptLine } from '../src/core/receipt-store.js';
import { verificationProof } from '../src/core/verification.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

const many = (n) => Array.from({ length: n }, (_, i) => `linha ${i + 1}`).join('\n');
const check = (stdout) => ({ status: 'failed', projectCommandsRun: true, capabilities: {}, checks: [{ name: 'commands:check', status: 'failed', message: 'falharam: test', result: { ok: false, stdout, stderr: 'erro' } }] });

test('CA-23: stdout truncado às últimas 40 linhas com omittedLines correto', () => {
  const cut = tail(many(100));
  assert.equal(cut.omitted, 60);
  assert.equal(cut.text.split('\n').length, 40);
  assert.equal(cut.text.split('\n')[0], 'linha 61');
  const payload = truncateOutputs({ checks: [{ result: { stdout: many(45), stderr: 'x' } }] });
  assert.deepEqual(payload.checks[0].result.omittedLines, { stdout: 5 });
  assert.equal(truncateOutputs({ stdout: many(10) }).omittedLines, undefined);
});

test('CA-23: receipt com detail full guarda a saída inteira', async () => {
  const root = await flowProject();
  const full = await generateReceipt(root, { check: check(many(100)), detail: 'full' });
  assert.equal(full.check.checks[0].result.stdout.split('\n').length, 100);
  const cut = await generateReceipt(root, { check: check(many(100)) });
  assert.equal(cut.check.checks[0].result.omittedLines.stdout, 60);
});

// CA-22 measures real bytes on disk: the folder receipt (summary.json,
// checks.json, agent-decisions.md) against its line in receipts.jsonl, both
// written by one generateReceipt with layout both over the engine's own check
// (tests/fixtures/engine-check.json: runCheck of this repo, captured with
// --skip-project-commands, so the payload has a real check's shape and size).
const BOTH = 'name: x\nreceipts:\n  layout: both\n';

async function receiptBytes(result) {
  const root = await flowProject();
  await put(root, '.nano/project.yml', BOTH);
  const receipt = await generateReceipt(root, { check: result, usageInfo: { usage: null, usageReason: 'sem adapter', usageWarnings: [] } });
  let folder = 0;
  for (const name of await readdir(receipt.dir)) folder += (await stat(path.join(receipt.dir, name))).size;
  const line = Buffer.byteLength((await readFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), 'utf8')).trim());
  return { folder, line };
}

test('CA-22: linha do receipts.jsonl ocupa ≤ 20% dos bytes reais do receipt em pasta (verde e com falha de 500 linhas)', async () => {
  const green = JSON.parse(await readFile(path.join('tests', 'fixtures', 'engine-check.json'), 'utf8'));
  const failing = structuredClone(green);
  failing.status = 'failed';
  const stdout = Array.from({ length: 500 }, (_, i) => `ok ${i} - teste numero ${i}`).join('\n');
  failing.checks.push({ name: 'commands:check', status: 'failed', message: 'falharam: test', result: { ok: false, stdout, stderr: 'erro' } });
  for (const [label, result] of [['verde', green], ['com falha', failing]]) {
    const { folder, line } = await receiptBytes(result);
    assert.ok(line <= folder * 0.2, `${label}: linha ${line} vs pasta ${folder} (${((100 * line) / folder).toFixed(1)}%)`);
  }
});

test('CA-22: a linha guarda as últimas 20 linhas da falha; a pasta guarda 40; omittedLines conta sobre a saída original', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', BOTH);
  const receipt = await generateReceipt(root, { check: check(many(500)) });
  const folder = JSON.parse(await readFile(path.join(receipt.dir, 'checks.json'), 'utf8')).checks[0].result;
  assert.equal(folder.stdout.split('\n').length, 40);
  const line = JSON.parse((await readFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), 'utf8')).trim());
  const kept = line.failures[0].result;
  assert.equal(kept.stdout.split('\n').length, 20);
  assert.equal(kept.stdout.split('\n')[0], 'linha 481');
  assert.deepEqual(kept.omittedLines, { stdout: 480 });
});

test('layout padrão jsonl: uma linha por receipt, sem pasta; dir e both continuam disponíveis', async () => {
  const root = await flowProject();
  await generateReceipt(root, { check: check('ok') });
  const dir = path.join(root, '.nano', 'receipts');
  assert.deepEqual(await readdir(dir), ['receipts.jsonl']);
  await put(root, '.nano/project.yml', 'name: x\nreceipts:\n  layout: both\n');
  const both = await generateReceipt(root, { check: check('ok') });
  assert.ok((await readdir(dir)).includes(both.summary.receiptId));
  const lines = (await readFile(path.join(dir, 'receipts.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(lines.length, 2);
  assert.equal((await readReceipts(root)).length, 2, 'linha e pasta do mesmo receipt contam uma vez');
});

test('CA-18: decisions renderizadas em agent-decisions.md; sem decisions o arquivo diz que não houve', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nreceipts:\n  layout: dir\n');
  const decisions = [{ what: 'Usar JSONL', why: 'append barato', files: ['src/core/receipt.js'] }];
  const withDecisions = await generateReceipt(root, { decisions, check: GREEN });
  const text = await readFile(path.join(withDecisions.dir, 'agent-decisions.md'), 'utf8');
  assert.match(text, /Usar JSONL/);
  assert.match(text, /append barato/);
  assert.deepEqual(withDecisions.summary.decisions, decisions);
  assert.match(renderDecisions([]), /Nenhuma decisão registrada/);
});

test('CA-24: receipt migrate é idempotente e não apaga pastas', async () => {
  const root = await flowProject();
  for (const id of ['2026-01-01T00-00-00-000Z', '2026-01-02T00-00-00-000Z']) {
    await mkdir(path.join(root, '.nano', 'receipts', id), { recursive: true });
    await writeFile(path.join(root, '.nano', 'receipts', id, 'summary.json'), JSON.stringify({ schemaVersion: '1.0', receiptId: id, status: 'passed' }));
  }
  const first = await migrateReceipts(root);
  const second = await migrateReceipts(root);
  assert.equal(first.migrated, 2);
  assert.equal(second.migrated, 0);
  const lines = (await readFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(lines.length, 2);
  assert.equal((await readdir(path.join(root, '.nano', 'receipts'))).length, 3);
});

test('RF-29a: prova de verificação não some nem aparece ao trocar o layout', async () => {
  const root = await flowProject();
  // Spec 007 (RF-A4-1): a real check records the tree state it saw.
  const green = async () => ({ status: 'passed', projectCommandsRun: true, capabilities: {}, checks: [], stateId: (await treeState(root)).stateId });
  await generateReceipt(root, { check: await green() });
  assert.equal((await verificationProof(root)).proven, true);
  // Spec 007 (RF-A4-2): switching the layout edits a tracked file, so it is a
  // new tree. It is committed and its green check lands in receipts.jsonl, as
  // an engine still on the jsonl default wrote it, before reading with `dir`.
  await put(root, '.nano/project.yml', 'name: x\nreceipts:\n  layout: dir\n');
  const head = commitAll(root, 'layout dir');
  const previous = await latestReceipt(root);
  await appendReceiptLine(root, receiptLine({ ...previous, receiptId: `${previous.receiptId}-b`, headSha: head, stateId: (await green()).stateId }));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await verificationProof(root)).proven, true, 'jsonl continua sendo lido com layout dir');
  await generateReceipt(root, { check: { status: 'failed', projectCommandsRun: true, capabilities: {}, checks: [] } });
  assert.equal((await latestReceipt(root)).status, 'failed');
  assert.equal((await verificationProof(root)).proven, false);
});
