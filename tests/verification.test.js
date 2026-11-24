import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
// The proof is a gate (gates.js); the capability reports runCheck adds on top
// play no part in it.
import { runGates } from '../src/core/gates.js';
import { generateReceipt } from '../src/core/receipt.js';
import { latestReceipt, writeFolderSummary } from '../src/core/receipt-store.js';
import { treeState } from '../src/core/tree-state.js';
import { readFile } from 'node:fs/promises';

// Spec 007 (RF-A4-2): a proof names the tree state its check saw. Receipts
// written by hand here carry the stateId a real check of this tree records.
const currentStateId = async (root) => (await treeState(root)).stateId;

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-verify-'));

async function writeValidProject(root, { requireProof = false } = {}) {
  await mkdir(path.join(root, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(root, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(root, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste.\n');
  const rule = requireProof ? '  require_verification_proof:\n    enabled: true\n' : '';
  await writeFile(path.join(root, '.nano', 'policies', 'quality.yml'), `schema_version: 1.0\nrules:\n${rule}`);
}

function initGit(root) {
  const run = (args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
  run(['init', '-q']);
  run(['config', 'user.email', 't@t']);
  run(['config', 'user.name', 't']);
  run(['add', '-A']);
  run(['commit', '-q', '-m', 'init']);
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim();
}

// Spec 007 C3 (RF-C3-5): a proof needs a receipt on the hash chain, so the
// hand-written summaries go through the engine's chained folder writer.
async function writeReceipt(root, stamp, summary) {
  await writeFolderSummary(root, { receiptId: stamp, ...summary });
}

test('policy desligada: runGates não adiciona gate verification:proof', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: false });
  const result = await runGates(root, { skipProjectCommands: true });
  assert.equal(result.checks.find((c) => c.name === 'verification:proof'), undefined);
});

test('policy ligada sem receipt de verificação completa: gate falha', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: true });
  initGit(root);
  const result = await runGates(root, { skipProjectCommands: true });
  const gate = result.checks.find((c) => c.name === 'verification:proof');
  assert.equal(gate.status, 'failed');
  assert.equal(result.status, 'failed');
});

test('policy ligada com receipt completo verde do HEAD atual: gate passa', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: true });
  const head = initGit(root);
  await writeReceipt(root, '2026-01-01T00-00-00-000Z', { status: 'passed', projectCommandsRun: true, headSha: head, stateId: await currentStateId(root) });
  const result = await runGates(root, { skipProjectCommands: true });
  const gate = result.checks.find((c) => c.name === 'verification:proof');
  assert.equal(gate.status, 'passed');
});

test('receipt vermelho não prova nada: gate falha', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: true });
  const head = initGit(root);
  await writeReceipt(root, '2026-01-01T00-00-00-000Z', { status: 'failed', projectCommandsRun: true, headSha: head });
  const result = await runGates(root, { skipProjectCommands: true });
  assert.equal(result.checks.find((c) => c.name === 'verification:proof').status, 'failed');
});

test('receipt sem comandos de projeto (check rápido) não prova: gate falha', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: true });
  const head = initGit(root);
  await writeReceipt(root, '2026-01-01T00-00-00-000Z', { status: 'passed', projectCommandsRun: false, headSha: head });
  const result = await runGates(root, { skipProjectCommands: true });
  assert.equal(result.checks.find((c) => c.name === 'verification:proof').status, 'failed');
});

test('runGates marca projectCommandsRun conforme o modo do check', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: false });
  const skipped = await runGates(root, { skipProjectCommands: true });
  const full = await runGates(root, { skipProjectCommands: false });
  assert.equal(skipped.projectCommandsRun, false);
  assert.equal(full.projectCommandsRun, true);
});

test('generateReceipt grava projectCommandsRun e headSha do commit atual', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: false });
  const head = initGit(root);
  const check = { status: 'passed', projectCommandsRun: true, checks: [], capabilities: {} };
  await generateReceipt(root, { check });
  const summary = await latestReceipt(root);
  assert.equal(summary.projectCommandsRun, true);
  assert.equal(summary.headSha, head);
});

test('receipt de HEAD antigo não prova o estado atual: gate falha', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: true });
  initGit(root);
  await writeReceipt(root, '2026-01-01T00-00-00-000Z', { status: 'passed', projectCommandsRun: true, headSha: 'deadbeef' });
  const result = await runGates(root, { skipProjectCommands: true });
  const gate = result.checks.find((c) => c.name === 'verification:proof');
  assert.equal(gate.status, 'failed');
});

test('CA-17: runGates com require_verification_proof reprova receipt só de afetados e aceita o completo', async () => {
  const root = await dir();
  await writeValidProject(root, { requireProof: true });
  initGit(root);
  const usageInfo = { usage: null, usageReason: 'sem adapter', usageWarnings: [] };
  const green = { status: 'passed', projectCommandsRun: true, checks: [], capabilities: {}, stateId: await currentStateId(root) };
  await generateReceipt(root, { check: { ...green, affected: { mode: 'affected', tests: ['tests/a.test.js'], fallbackReason: null } }, usageInfo });
  const refused = (await runGates(root, { skipProjectCommands: true })).checks.find((c) => c.name === 'verification:proof');
  assert.equal(refused.status, 'failed');
  assert.match(refused.message, /só rodou testes afetados; rode o check completo/);
  await generateReceipt(root, { check: green, usageInfo });
  const accepted = (await runGates(root, { skipProjectCommands: true })).checks.find((c) => c.name === 'verification:proof');
  assert.equal(accepted.status, 'passed');
});
