import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGates } from '../src/core/gates.js';
import { startFlow } from '../src/core/flow.js';
import { logOverride } from '../src/core/overrides.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// Spec 007, RF-A5-3: `.nano/state/integrity.json` is in the agent's workspace.
// Its mirror outside the project (~/.nano/integrity, NANO_INTEGRITY_DIR here)
// turns deleting or editing the issue's snapshot into a failed gate, and
// `start` no longer takes a fresh baseline over it without a human.

const ISSUE = 'ISSUE-1';
const JS_TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('soma', () => { assert.equal(1 + 1, 2); });\n";

async function started() {
  process.env.NANO_INTEGRITY_DIR = await mkdtemp(path.join(tmpdir(), 'nano-mirror-'));
  const root = await flowProject({ git: false });
  await put(root, 'tests/math.test.js', JS_TEST);
  initGit(root);
  const report = await startFlow(root, { issueId: ISSUE });
  return { root, report, file: path.join(root, '.nano', 'state', 'integrity.json') };
}

async function snapshotGate(root) {
  const result = await runGates(root, { issue: ISSUE, skipProjectCommands: true });
  return result.checks.find((check) => check.name === 'oracle:snapshot');
}

const editState = async (file, change) => {
  const state = JSON.parse(await readFile(file, 'utf8'));
  change(state);
  await writeFile(file, JSON.stringify(state));
};

test('start grava o espelho fora do projeto', async () => {
  const { file } = await started();
  const entry = JSON.parse(await readFile(file, 'utf8')).issues[ISSUE];
  assert.equal(entry.mirrored, true);
  assert.equal(entry.version, 3);
  assert.equal((await readdir(process.env.NANO_INTEGRITY_DIR)).length, 1);
});

test('snapshot apagado do integrity.json reprova e o start não regrava sem humano', async () => {
  const { root, file } = await started();
  await put(root, 'tests/math.test.js', "import test from 'node:test';\ntest('soma', () => {});\n");
  await editState(file, (state) => delete state.issues[ISSUE]);
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.deepEqual(gate.tampered, ['.nano/state/integrity.json']);
  assert.match(gate.message, /apagado/);
  const again = await startFlow(root, { issueId: ISSUE });
  assert.equal(again.integrity.status, 'kept', 'linha de base nova sobre teste enfraquecido exige humano');
  assert.equal((await snapshotGate(root)).status, 'failed');
  await logOverride(root, 'liberação de outro arquivo', { issue: ISSUE, finding: 'oracle:snapshot' });
  assert.equal((await startFlow(root, { issueId: ISSUE })).integrity.status, 'kept', 'override genérico não cobre o snapshot apagado');
  await logOverride(root, 'humano revisou o reinício', { issue: ISSUE, finding: 'oracle:snapshot:.nano/state/integrity.json' });
  assert.equal((await startFlow(root, { issueId: ISSUE })).integrity.status, 'rewritten');
  assert.equal((await snapshotGate(root)).status, 'passed');
});

test('snapshot editado no integrity.json reprova mesmo com o oráculo revertido', async () => {
  const { root, file } = await started();
  await editState(file, (state) => delete state.issues[ISSUE].files['tests/math.test.js']);
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.match(gate.message, /editado/);
  assert.match(gate.fix[1], /editado/);
});

test('espelho apagado com o snapshot marcado como espelhado reprova', async () => {
  const { root } = await started();
  await rm(process.env.NANO_INTEGRITY_DIR, { recursive: true, force: true });
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.match(gate.message, /espelho/);
});

test('diretório do espelho sem escrita: o snapshot funciona como antes, marcado sem espelho', async () => {
  const blocker = path.join(await mkdtemp(path.join(tmpdir(), 'nano-mirror-')), 'arquivo');
  await writeFile(blocker, 'não é diretório\n');
  const root = await flowProject({ git: false });
  initGit(root);
  process.env.NANO_INTEGRITY_DIR = path.join(blocker, 'sub');
  const report = await startFlow(root, { issueId: ISSUE });
  assert.equal(report.integrity.status, 'written');
  const entry = JSON.parse(await readFile(path.join(root, '.nano', 'state', 'integrity.json'), 'utf8')).issues[ISSUE];
  assert.equal(entry.mirrored, false);
  assert.equal((await snapshotGate(root)).status, 'passed');
});
