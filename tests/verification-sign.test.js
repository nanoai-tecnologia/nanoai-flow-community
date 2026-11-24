import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateReceipt } from '../src/core/receipt.js';
import { verifyReceipts } from '../src/core/receipt-verify.js';
import { verificationProof } from '../src/core/verification.js';
import { treeState } from '../src/core/tree-state.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// Spec 007, wave C, C3: receipt signature (RF-C3-4, RF-C3-6, RF-C3-8;
// CA-C3-6, CA-C3-7 of wave-c/C3-receipt-intoto.md). Keys are throwaway, made
// in temp dirs; without ssh-keygen the signing tests are skipped with a reason.

const usageInfo = { usage: null, usageReason: 'sem adapter', usageWarnings: [] };
const lines = async (root) => (await readFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), 'utf8')).trim().split('\n');
const green = async (root, extra = {}) => ({ status: 'passed', projectCommandsRun: true, capabilities: {}, checks: [], stateId: (await treeState(root)).stateId, ...extra });
const receipt = async (root, extra = {}) => generateReceipt(root, { check: await green(root, extra), usageInfo });

const KEYGEN = spawnSync('ssh-keygen', ['-?'], { encoding: 'utf8' });
const NO_KEYGEN = KEYGEN.error ? `ssh-keygen indisponível (${KEYGEN.error.code}); assinatura não testada nesta máquina` : false;

async function throwawayKey(label) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-c3-key-'));
  const key = path.join(dir, 'id_ed25519');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', label, '-f', key]);
  return { key, signer: `${label} namespaces="nano-receipt" ${(await readFile(`${key}.pub`, 'utf8')).trim()}\n` };
}

async function signedProject(signer, extra = '') {
  const root = await flowProject();
  await put(root, '.nano/project.yml', `name: x\nreceipt:\n  sign: ssh\n  key: '${signer.key.split(path.sep).join('/')}'\n${extra}`);
  await put(root, '.nano/policies/allowed_signers', signer.signer);
  commitAll(root, 'assinatura');
  return root;
}

test('CA-C3-6: receipt assinado com ssh-keygen: assinatura destacada, sem material de chave, verificada pelos signatários', { skip: NO_KEYGEN }, async () => {
  const alice = await throwawayKey('alice');
  const root = await signedProject(alice);
  const result = await receipt(root);
  assert.equal(result.signature.status, 'signed', result.signature.reason);
  const sig = await readFile(path.join(root, '.nano', 'receipts', 'sig', `${result.summary.receiptId}.sig`), 'utf8');
  assert.match(sig, /BEGIN SSH SIGNATURE/);
  const line = (await lines(root))[0];
  assert.equal(line.includes(alice.signer.split(' ')[3]), false, 'chave pública fora da linha');
  assert.equal(/PRIVATE|BEGIN SSH/.test(line), false, 'nada de chave na linha');
  const report = await verifyReceipts(root);
  assert.deepEqual([report.status, report.signatures.valid, report.signatures.invalid], ['passed', 1, []]);
  const mallory = await throwawayKey('mallory');
  await put(root, '.nano/policies/allowed_signers', mallory.signer);
  const foreign = await verifyReceipts(root);
  assert.equal(foreign.status, 'failed');
  assert.match(foreign.signatures.invalid[0].reason, /não confere/);
});

test('CA-C3-6: assinatura de outro conteúdo não vale para o receipt', { skip: NO_KEYGEN }, async () => {
  const alice = await throwawayKey('alice');
  const root = await signedProject(alice);
  const first = await receipt(root);
  const second = await receipt(root);
  const sigDir = path.join(root, '.nano', 'receipts', 'sig');
  await writeFile(path.join(sigDir, `${second.summary.receiptId}.sig`), await readFile(path.join(sigDir, `${first.summary.receiptId}.sig`)));
  const report = await verifyReceipts(root);
  assert.deepEqual(report.signatures.invalid.map((item) => item.receiptId), [second.summary.receiptId]);
});

test('CA-C3-7: require_signature exige assinatura válida e recusa resultado em cache', { skip: NO_KEYGEN }, async () => {
  const unsigned = await flowProject({ requireProof: true });
  await put(unsigned, '.nano/project.yml', 'name: x\nreceipt:\n  require_signature: true\n');
  commitAll(unsigned, 'estrito');
  await receipt(unsigned);
  assert.match((await verificationProof(unsigned)).reason, /require_signature: assinatura do último receipt inválida \(sem assinatura\)/);
  const alice = await throwawayKey('alice');
  const root = await signedProject(alice, '  require_signature: true\n');
  await receipt(root);
  assert.equal((await verificationProof(root)).proven, true);
  await receipt(root, { cached: [{ command: 'test', key: `sha256:${'0'.repeat(64)}`, scope: 'tree', at: 'x' }] });
  assert.match((await verificationProof(root)).reason, /resultado em cache não prova/);
});

test('CA-C3-7: no modo estrito o check do receipt roda sem cache (rule de quality.yml)', async () => {
  const { checkFlow, receiptFlow } = await import('../src/core/flow.js');
  const root = await flowProject();
  await put(root, '.nano/policies/quality.yml', 'schema_version: 1.0\nrules:\n  require_verification_proof:\n    enabled: true\n    require_signature: true\n');
  commitAll(root, 'estrito pela policy');
  await checkFlow(root, {});
  const strict = await receiptFlow(root, {});
  assert.equal(strict.summary.cached, undefined, 'nenhum resultado reaproveitado do cache');
});
