import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicationGate } from '../src/core/duplication-gate.js';
import { flowProject, put } from './flow-fixture.js';

// QG-03: duplicação de blocos + reuso por mudança. Opt-in; advisory por padrão.

const BLOCK = [
  'export function handlerA(input) {',
  '  const parsed = parseInput(input);',
  '  const scored = scoreParsed(parsed);',
  '  const ranked = rankScored(scored);',
  '  return ranked.slice(0, 10);',
  '}'
].join('\n') + '\n';

async function policy(root, body) {
  await put(root, '.nano/policies/quality.yml', `rules:\n  duplication:\n    enabled: true\n    min_block_lines: 4\n    ${body}`);
}

test('duplicationGate sem policy não emite nada (null)', async () => {
  const root = await flowProject();
  await put(root, 'src/a.js', BLOCK);
  assert.equal(await duplicationGate(root), null);
});

test('duplicationGate enforce reprova bloco duplicado em código novo', async () => {
  const root = await flowProject();
  await policy(root, 'mode: enforce\n    max_blocks: 0\n');
  await put(root, 'src/a.js', BLOCK);
  await put(root, 'src/b.js', BLOCK.replace('handlerA', 'handlerB'));
  const gate = await duplicationGate(root);
  assert.equal(gate.status, 'failed');
  assert.ok(gate.metrics.clones >= 1);
  assert.ok(Array.isArray(gate.fix) && gate.fix.length >= 1);
});

test('duplicationGate advisory mede mas não reprova', async () => {
  const root = await flowProject();
  await policy(root, 'mode: advisory\n    max_blocks: 0\n');
  await put(root, 'src/a.js', BLOCK);
  await put(root, 'src/b.js', BLOCK.replace('handlerA', 'handlerB'));
  const gate = await duplicationGate(root);
  assert.equal(gate.mode, 'advisory');
  assert.equal(gate.status, 'passed');
  assert.ok(gate.metrics.clones >= 1);
});

test('duplicationGate passa quando não há duplicação nova', async () => {
  const root = await flowProject();
  await policy(root, 'mode: enforce\n    max_blocks: 0\n');
  await put(root, 'src/a.js', BLOCK);
  const gate = await duplicationGate(root);
  assert.equal(gate.status, 'passed');
});

test('duplicationGate sem git devolve diff não medido', async () => {
  const root = await flowProject({ git: false });
  await policy(root, 'mode: enforce\n    max_blocks: 0\n');
  await put(root, 'src/a.js', BLOCK);
  const gate = await duplicationGate(root);
  assert.equal(gate.status, 'passed');
  assert.match(gate.message, /diff não medido/);
});

test('duplicationGate com reuse desligado não reporta reuso', async () => {
  const root = await flowProject();
  await policy(root, 'mode: advisory\n    max_blocks: 0\n    reuse: false\n');
  await put(root, 'src/a.js', BLOCK);
  const gate = await duplicationGate(root);
  assert.equal(gate.metrics.reuseCalls, undefined);
});

test('duplicationGate reporta sinal de reuso', async () => {
  const root = await flowProject();
  await policy(root, 'mode: advisory\n    max_blocks: 0\n    reuse: true\n');
  await put(root, 'src/lib.js', 'export function parseInput(x) { return x; }\n');
  await put(root, 'src/use.js', 'import { parseInput } from "./lib.js";\nexport const r = parseInput(1);\nexport function brandNew() { return 2; }\n');
  const gate = await duplicationGate(root);
  assert.equal(typeof gate.metrics.reuseCalls, 'number');
  assert.equal(typeof gate.metrics.newDefs, 'number');
  assert.ok(gate.metrics.reuseCalls >= 1);
});
