import test from 'node:test';
import assert from 'node:assert/strict';
import { maintainabilityGate } from '../src/core/maintainability-gate.js';
import { statementFields } from '../src/core/receipt-statement.js';
import { fileMetrics } from '../src/core/maintainability.js';
import { flowProject, put } from './flow-fixture.js';

// QG-06: maintainability gate with regression relative to the previous receipt.

const SIMPLE = 'export const soma = (a, b) => a + b;\n';
const COMPLEX = [
  'export function soma(items) {',
  '  for (const i of items) { if (i.a && i.b) { while (i.c) { if (i.d || i.e) i.c = false; } } }',
  '  return items;',
  '}'
].join('\n') + '\n';

async function enableRule(root, mode = 'enforce') {
  await put(root, '.nano/policies/quality.yml', `rules:\n  maintainability:\n    enabled: true\n    mode: ${mode}\n`);
}

async function seedReceipt(root, file, metrics) {
  const line = JSON.stringify({ receiptId: 'r0', status: 'passed', intoto: { maintainability: { files: { [file]: metrics } } } });
  await put(root, '.nano/receipts/receipts.jsonl', `${line}\n`);
}

test('maintainabilityGate sem policy não emite nada (null)', async () => {
  const root = await flowProject();
  await put(root, 'src/app.js', COMPLEX);
  assert.equal(await maintainabilityGate(root), null);
});

test('maintainabilityGate sem receipt anterior registra e passa', async () => {
  const root = await flowProject();
  await enableRule(root);
  await put(root, 'src/app.js', COMPLEX);
  const gate = await maintainabilityGate(root);
  assert.equal(gate.status, 'passed');
  assert.ok(gate.snapshot.files['src/app.js'], 'grava o snapshot do arquivo tocado');
  assert.match(gate.snapshot.digest, /^[0-9a-f]{64}$/);
});

test('maintainabilityGate enforce reprova regressão vs. baseline do receipt', async () => {
  const root = await flowProject();
  await enableRule(root);
  await seedReceipt(root, 'src/app.js', fileMetrics(SIMPLE)); // base: simples
  await put(root, 'src/app.js', COMPLEX);                     // agora: pior
  const gate = await maintainabilityGate(root);
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.file === 'src/app.js' && v.worse.length));
  assert.ok(Array.isArray(gate.fix) && gate.fix.length >= 1);
});

test('maintainabilityGate passa quando a mudança melhora as métricas', async () => {
  const root = await flowProject();
  await enableRule(root);
  await seedReceipt(root, 'src/app.js', fileMetrics(COMPLEX)); // base: pior
  await put(root, 'src/app.js', SIMPLE);                       // agora: melhor
  const gate = await maintainabilityGate(root);
  assert.equal(gate.status, 'passed');
});

test('maintainabilityGate advisory mede mas nunca reprova', async () => {
  const root = await flowProject();
  await enableRule(root, 'advisory');
  await seedReceipt(root, 'src/app.js', fileMetrics(SIMPLE));
  await put(root, 'src/app.js', COMPLEX);
  const gate = await maintainabilityGate(root);
  assert.equal(gate.mode, 'advisory');
  assert.equal(gate.status, 'passed');
  assert.ok(gate.advisories.length >= 1);
});

test('statementFields carrega o snapshot de manutenibilidade no intoto', async () => {
  const root = await flowProject();
  const check = { checks: [{ name: 'quality:maintainability', status: 'passed', snapshot: { files: { 'src/app.js': fileMetrics(SIMPLE) }, digest: 'a'.repeat(64) } }] };
  const fields = await statementFields(root, check, {});
  assert.ok(fields.intoto.maintainability.files['src/app.js']);
  // Without the gate, the receipt does not gain the field.
  const without = await statementFields(root, { checks: [] }, {});
  assert.equal(without.intoto.maintainability, undefined);
});
