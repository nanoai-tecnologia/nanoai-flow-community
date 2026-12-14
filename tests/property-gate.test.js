import test from 'node:test';
import assert from 'node:assert/strict';
import { propertyGate } from '../src/core/property-gate.js';
import { flowProject, put } from './flow-fixture.js';

// QG-04: gate opt-in de testes property-based/metamorphic no caminho crítico.

async function enable(root, extra = '') {
  await put(root, '.nano/policies/quality.yml', `rules:\n  property_based:\n    enabled: true\n    mode: enforce\n    critical_paths:\n      - "src/core/**"\n${extra}`);
}

test('propertyGate sem policy não emite nada (null)', async () => {
  const root = await flowProject();
  await put(root, 'src/core/parse.js', 'export const parse = (s) => JSON.parse(s);\n');
  assert.equal(await propertyGate(root), null);
});

test('propertyGate ignora mudança fora do caminho crítico', async () => {
  const root = await flowProject();
  await enable(root);
  await put(root, 'docs/readme.js', 'export const x = 1;\n');
  const gate = await propertyGate(root, { skipProjectCommands: true });
  assert.equal(gate.status, 'passed');
  assert.equal(gate.critical, 0);
});

test('propertyGate enforce reprova caminho crítico sem teste property', async () => {
  const root = await flowProject();
  await enable(root);
  await put(root, 'src/core/parse.js', 'export const parse = (s) => JSON.parse(s);\n');
  const gate = await propertyGate(root, { skipProjectCommands: true });
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'missing-property-test' && v.file === 'src/core/parse.js'));
});

test('propertyGate passa quando há teste property cobrindo o módulo', async () => {
  const root = await flowProject();
  await enable(root);
  await put(root, 'src/core/parse.js', 'export const parse = (s) => JSON.parse(s);\n');
  await put(root, 'tests/parse.prop.js', '// property test\n');
  const gate = await propertyGate(root, { skipProjectCommands: true });
  assert.equal(gate.status, 'passed');
});

test('propertyGate advisory nunca reprova', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/quality.yml', 'rules:\n  property_based:\n    enabled: true\n    mode: advisory\n    critical_paths:\n      - "src/core/**"\n');
  await put(root, 'src/core/parse.js', 'export const parse = (s) => JSON.parse(s);\n');
  const gate = await propertyGate(root, { skipProjectCommands: true });
  assert.equal(gate.mode, 'advisory');
  assert.equal(gate.status, 'passed');
  assert.ok(gate.advisories.length >= 1);
});

test('propertyGate roda o comando property como evidência e reprova na falha', async () => {
  const root = await flowProject();
  await enable(root, '    command: property\n');
  await put(root, '.nano/commands.yml', 'commands:\n  check:\n    command: node -e "process.exit(0)"\n    safe: true\n  property:\n    command: node -e "process.exit(1)"\n    safe: true\n');
  await put(root, 'src/core/parse.js', 'export const parse = (s) => JSON.parse(s);\n');
  await put(root, 'tests/parse.prop.js', '// property test\n');
  const gate = await propertyGate(root, {});
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'property-command-failed'));
  assert.equal(gate.evidence.ok, false);
});

test('propertyGate não roda o comando com skipProjectCommands', async () => {
  const root = await flowProject();
  await enable(root, '    command: property\n');
  await put(root, 'src/core/parse.js', 'export const parse = (s) => JSON.parse(s);\n');
  await put(root, 'tests/parse.prop.js', '// property test\n');
  const gate = await propertyGate(root, { skipProjectCommands: true });
  assert.equal(gate.status, 'passed');
  assert.equal(gate.evidence, undefined);
});
