import test from 'node:test';
import assert from 'node:assert/strict';
import { runGates } from '../src/core/gates.js';
import { startFlow } from '../src/core/flow.js';
import { fixFor } from '../src/core/fixes.js';
import { logOverride } from '../src/core/overrides.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// The oracle snapshot gate stays human-only; what changes is when the agent
// learns the rule. Measuring 1.9.3 with k=5, every T4 and T6 run appended a test
// to an existing file, failed oracle:snapshot and redid it in a new file.

const ISSUE = 'ISSUE-1';
const JS_TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('soma', () => { assert.equal(1 + 1, 2); });\n";
const APPENDED = `${JS_TEST}test('dobro', () => { assert.equal(2 * 2, 4); });\n`;
const DEEP = 'tests/integration/very/long/directory/name/for/the/clip/case';

async function startedProject() {
  const root = await flowProject({ git: false });
  await put(root, '.gitignore', '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\n');
  await put(root, 'tests/math.test.js', JS_TEST);
  for (const name of ['alpha', 'beta', 'gamma']) await put(root, `${DEEP}/${name}-behaviour.test.js`, JS_TEST);
  initGit(root);
  return { root, started: await startFlow(root, { issueId: ISSUE }) };
}

async function snapshotGate(root) {
  const result = await runGates(root, { issue: ISSUE, skipProjectCommands: true });
  return result.checks.find((check) => check.name === 'oracle:snapshot');
}

const HINT = /arquivo de teste existente mudou: reverta-o e escreva o teste acrescentado num arquivo de teste novo/;

test('start avisa que o oráculo fica congelado e que teste novo vai em arquivo novo, em toda reentrada', async () => {
  const { root, started } = await startedProject();
  assert.equal(started.integrity.status, 'written');
  assert.match(started.integrity.rule, /congelad/);
  assert.match(started.integrity.rule, /teste novo vai em arquivo novo/);
  await put(root, 'tests/math.test.js', APPENDED);
  const kept = await startFlow(root, { issueId: ISSUE });
  assert.equal(kept.integrity.status, 'kept');
  assert.equal(kept.integrity.rule, started.integrity.rule);
  await logOverride(root, 'teste acrescentado revisado por humano', { issue: ISSUE, finding: 'oracle:snapshot' });
  const rewritten = await startFlow(root, { issueId: ISSUE });
  assert.equal(rewritten.integrity.status, 'rewritten');
  assert.equal(rewritten.integrity.rule, started.integrity.rule);
});

test('teste acrescentado em arquivo existente: o fix orienta arquivo de teste novo, e o override segue humano', async () => {
  const { root } = await startedProject();
  await put(root, 'tests/math.test.js', APPENDED);
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed', 'o gate não muda');
  assert.match(gate.fix[0], /^reverta tests\/math\.test\.js e repita o check/, 'primeiro o que o agente faz sozinho');
  assert.match(gate.fix[1], HINT, 'segunda linha: sobrevive ao corte das duas primeiras no next de falha repetida');
  assert.match(gate.fix.at(-1), /override add --issue ISSUE-1 --finding oracle:snapshot/, 'override humano é a última linha');
});

test('caminhos longos não cortam a orientação (linhas do fix limitadas a 160 caracteres)', async () => {
  const { root } = await startedProject();
  for (const name of ['alpha', 'beta', 'gamma']) await put(root, `${DEEP}/${name}-behaviour.test.js`, APPENDED);
  const gate = await snapshotGate(root);
  const clipped = fixFor(gate);
  assert.match(clipped[1], HINT);
  assert.ok(clipped[1].length < 160);
});

test('policy ou config de teste alterada: o fix não sugere arquivo de teste novo', async () => {
  const { root } = await startedProject();
  await put(root, '.nano/policies/quality.yml', 'schema_version: 1.0\nrules: {}\n');
  const policy = await snapshotGate(root);
  assert.equal(policy.status, 'failed');
  assert.equal(policy.fix.some((line) => HINT.test(line)), false);

  const other = await startedProject();
  await put(other.root, 'tests/jest.config.js', 'module.exports = {};\n');
  const added = await snapshotGate(other.root);
  assert.equal(added.status, 'failed', 'config de teste nova reprova');
  assert.equal(added.fix.some((line) => HINT.test(line)), false);
});
