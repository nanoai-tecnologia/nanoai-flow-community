import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { generateReceipt } from '../src/core/receipt.js';
import { receiptLayout } from '../src/core/receipt-store.js';
import { verificationProof } from '../src/core/verification.js';
import { treeState } from '../src/core/tree-state.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// CA-30 (spec 006): the receipt layout is storage only. The same receipt
// sequence under `dir` and `jsonl` must give the same verification proof.

const usageInfo = { usage: null, usageReason: 'sem adapter', usageWarnings: [] };
const result = (status, extra = {}) => ({ status, projectCommandsRun: true, capabilities: {}, checks: [], ...extra });
const receiptsDir = (root) => path.join(root, '.nano', 'receipts');
// Spec 007 (RF-A4-1): a real check records the tree state it saw; the
// stand-in check results of the sequence carry the same stateId.
const checked = async (root, status, extra = {}) => result(status, { stateId: (await treeState(root)).stateId, ...extra });

const STEPS = [
  ['verde', async (root) => generateReceipt(root, { check: await checked(root, 'passed'), usageInfo })],
  ['vermelho', async (root) => generateReceipt(root, { check: await checked(root, 'failed'), usageInfo })],
  ['só afetados', async (root) => generateReceipt(root, { check: await checked(root, 'passed', { affected: { mode: 'affected', tests: ['tests/a.test.js'], fallbackReason: null } }), usageInfo })],
  ['completo de novo', async (root) => generateReceipt(root, { check: await checked(root, 'passed'), usageInfo })],
  ['outro HEAD', async (root) => { await writeFile(path.join(root, 'novo.txt'), 'x\n'); commitAll(root, 'novo commit'); }]
];

async function proofsFor(layout) {
  const root = await flowProject();
  await put(root, '.nano/project.yml', `name: x\nreceipts:\n  layout: ${layout}\n`);
  commitAll(root, 'layout');
  const proofs = [];
  for (const [label, step] of STEPS) {
    await step(root);
    const { proven, reason } = await verificationProof(root);
    proofs.push({ label, proven, reason });
  }
  return { root, proofs };
}

test('CA-30: mesma sequência de receipts em layout dir e jsonl dá a mesma prova de verificação', async () => {
  const dir = await proofsFor('dir');
  const jsonl = await proofsFor('jsonl');
  assert.deepEqual(jsonl.proofs, dir.proofs);
  assert.deepEqual(dir.proofs.map((item) => item.proven), [true, false, false, true, false]);
  assert.match(dir.proofs[1].reason, /não está verde/);
  assert.match(dir.proofs[2].reason, /só rodou testes afetados/);
  assert.match(dir.proofs[4].reason, /outro commit/);
  const dirEntries = await readdir(receiptsDir(dir.root));
  assert.equal(dirEntries.includes('receipts.jsonl'), false, 'layout dir não grava a linha');
  assert.equal(dirEntries.length, 4);
  assert.deepEqual(await readdir(receiptsDir(jsonl.root)), ['receipts.jsonl'], 'layout jsonl não grava pasta');
});

test('CA-30: chave receipt.layout da spec é aceita; receipts.layout vence quando as duas existem', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nreceipt:\n  layout: dir\n');
  assert.equal(await receiptLayout(root), 'dir');
  const receipt = await generateReceipt(root, { check: result('passed'), usageInfo });
  assert.deepEqual(await readdir(receiptsDir(root)), [receipt.summary.receiptId]);
  await put(root, '.nano/project.yml', 'name: x\nreceipts:\n  layout: jsonl\nreceipt:\n  layout: dir\n');
  assert.equal(await receiptLayout(root), 'jsonl');
  await put(root, '.nano/project.yml', 'name: x\nreceipt:\n  layout: invalido\n');
  assert.equal(await receiptLayout(root), 'jsonl');
});
