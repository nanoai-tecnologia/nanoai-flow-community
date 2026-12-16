import test from 'node:test';
import assert from 'node:assert/strict';
import { newCodeGate } from '../src/core/newcode-gate.js';
import { flowProject, put, initGit, commitAll } from './flow-fixture.js';

// QG-01: deterministic new-code gate (complexity + reliability on the touched
// lines). Opt-in via quality.yml; advisory by default; judges only the diff.

const COMPLEX_FN = 'export function grade(a, b, c, d) {\n' +
  '  if (a && b) return 1;\n  if (c || d) return 2;\n  for (const x of a) { while (x) {} }\n' +
  '  return a ? b : c;\n}\n';

async function enforce(root, rule = 'mode: enforce\n    max_complexity: 3\n') {
  await put(root, '.nano/policies/quality.yml', `rules:\n  new_code:\n    enabled: true\n    ${rule}`);
}

test('newCodeGate sem policy não emite nada (null)', async () => {
  const root = await flowProject();
  await put(root, 'src/feature.js', COMPLEX_FN);
  assert.equal(await newCodeGate(root), null);
});

test('newCodeGate advisory nunca reprova, mas mede a complexidade', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/quality.yml', 'rules:\n  new_code:\n    enabled: true\n    max_complexity: 1\n');
  await put(root, 'src/feature.js', COMPLEX_FN);
  const gate = await newCodeGate(root);
  assert.equal(gate.mode, 'advisory');
  assert.equal(gate.status, 'passed');
  assert.ok(gate.metrics.maxComplexity > 1);
});

test('newCodeGate enforce reprova função nova acima do limite de complexidade', async () => {
  const root = await flowProject();
  await enforce(root);
  await put(root, 'src/feature.js', COMPLEX_FN);
  const gate = await newCodeGate(root);
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'complexity' && v.file === 'src/feature.js'));
  assert.ok(Array.isArray(gate.fix) && gate.fix.length >= 1);
});

test('newCodeGate enforce reprova smell de reliability em código novo', async () => {
  const root = await flowProject();
  await enforce(root, 'mode: enforce\n    max_complexity: 50\n');
  await put(root, 'src/risky.js', 'export function f() {\n  try { go(); } catch (e) {}\n}\n');
  const gate = await newCodeGate(root);
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'empty-catch'));
});

test('newCodeGate enforce passa quando a mudança é simples', async () => {
  const root = await flowProject();
  await enforce(root, 'mode: enforce\n    max_complexity: 50\n');
  await put(root, 'src/simple.js', 'export const soma = (a, b) => a + b;\n');
  const gate = await newCodeGate(root);
  assert.equal(gate.status, 'passed');
  assert.deepEqual(gate.violations, []);
});

test('newCodeGate com a regra desligada não emite nada', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/quality.yml', 'rules:\n  new_code:\n    enabled: false\n');
  await put(root, 'src/feature.js', COMPLEX_FN);
  assert.equal(await newCodeGate(root), null);
});

test('newCodeGate ignora arquivo apagado', async () => {
  const root = await flowProject({ git: false });
  await put(root, 'src/gone.js', 'export const x = 1;\n');
  await enforce(root, 'mode: enforce\n    max_complexity: 50\n');
  initGit(root);
  const { rmSync } = await import('node:fs');
  rmSync(`${root}/src/gone.js`);
  const gate = await newCodeGate(root);
  assert.equal(gate.status, 'passed');
});

test('newCodeGate não julga complexidade que já existia na base', async () => {
  const root = await flowProject({ git: false });
  await put(root, 'src/legacy.js', COMPLEX_FN);
  await enforce(root);
  initGit(root);
  // Changes a trivial line in a file outside the complex function.
  await put(root, 'src/other.js', 'export const x = 1;\n');
  commitAll(root, 'base');
  await put(root, 'src/other.js', 'export const x = 2;\n');
  const gate = await newCodeGate(root);
  assert.equal(gate.status, 'passed', 'função complexa legada não entra no diff');
});
