import test from 'node:test';
import assert from 'node:assert/strict';
import { runGates } from '../src/core/gates.js';
import { startFlow } from '../src/core/flow.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// The oracle snapshot gate stays human-only; what changes is when the agent
// learns the rule. Measuring 1.9.3 with k=5, every T4 and T6 run appended a test
// to an existing file, failed oracle:snapshot and redid it in a new file.

const ISSUE = 'ISSUE-1';
const JS_TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('soma', () => { assert.equal(1 + 1, 2); });\n";

async function startedProject() {
  const root = await flowProject({ git: false });
  await put(root, '.gitignore', '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\n');
  await put(root, 'tests/math.test.js', JS_TEST);
  initGit(root);
  return { root, started: await startFlow(root, { issueId: ISSUE }) };
}

async function snapshotGate(root) {
  const result = await runGates(root, { issue: ISSUE, skipProjectCommands: true });
  return result.checks.find((check) => check.name === 'oracle:snapshot');
}

test('start avisa que o oráculo fica congelado e que teste novo vai em arquivo novo', async () => {
  const { started } = await startedProject();
  assert.equal(started.integrity.status, 'written');
  assert.match(started.integrity.rule, /congelad/);
  assert.match(started.integrity.rule, /teste novo vai em arquivo novo/);
});

test('teste acrescentado em arquivo existente: o fix sugere arquivo de teste novo, e o override segue humano', async () => {
  const { root } = await startedProject();
  await put(root, 'tests/math.test.js', `${JS_TEST}test('dobro', () => { assert.equal(2 * 2, 4); });\n`);
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed', 'o gate não muda');
  assert.match(gate.fix[0], /override add --issue ISSUE-1 --finding oracle:snapshot/);
  assert.match(gate.fix.at(-1), /^tests\/math\.test\.js: teste acrescentado\?/);
  assert.match(gate.fix.at(-1), /arquivo de teste novo/);
});

test('policy editada: o fix não sugere arquivo de teste novo', async () => {
  const { root } = await startedProject();
  await put(root, '.nano/policies/quality.yml', 'schema_version: 1.0\nrules: {}\n');
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.equal(gate.fix.some((line) => /arquivo de teste novo/.test(line)), false);
});
