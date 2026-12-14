import test from 'node:test';
import assert from 'node:assert/strict';
import { specContractsGate } from '../src/core/spec-contracts.js';
import { flowProject, put } from './flow-fixture.js';

// QG-05: specs SDD viram contratos executáveis (pre/pos/invariante como gate).

const CONTRACT = (ref) => `schema_version: 1.0\ncontracts:\n  CT-1:\n    kind: invariant\n    statement: "saída sempre ordenada"\n    verify:\n      command_ref: ${ref}\n`;

async function catalog(root, propertyExit = 0) {
  await put(root, '.nano/commands.yml', `commands:\n  check:\n    command: node -e "process.exit(0)"\n    safe: true\n  contract-ct1:\n    command: node -e "process.exit(${propertyExit})"\n    safe: true\n`);
}

test('specContractsGate sem contracts.yml não emite nada (null)', async () => {
  const root = await flowProject();
  assert.equal(await specContractsGate(root), null);
});

test('specContractsGate valida declaração: command_ref inexistente reprova', async () => {
  const root = await flowProject();
  await put(root, 'specs/001-x/contracts.yml', CONTRACT('nao-existe'));
  const gate = await specContractsGate(root, { skipProjectCommands: true });
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'contract-command-missing'));
});

test('specContractsGate reprova kind inválido', async () => {
  const root = await flowProject();
  await put(root, 'specs/001-x/contracts.yml', 'contracts:\n  CT-9:\n    kind: talvez\n    verify:\n      command_ref: check\n');
  const gate = await specContractsGate(root, { skipProjectCommands: true });
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'contract-kind-invalid'));
});

test('specContractsGate executa o contrato e reprova quando o comando falha', async () => {
  const root = await flowProject();
  await catalog(root, 1);
  await put(root, 'specs/001-x/contracts.yml', CONTRACT('contract-ct1'));
  const gate = await specContractsGate(root, {});
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'contract-failed' && v.id === 'CT-1'));
});

test('specContractsGate passa quando o contrato verifica', async () => {
  const root = await flowProject();
  await catalog(root, 0);
  await put(root, 'specs/001-x/contracts.yml', CONTRACT('contract-ct1'));
  const gate = await specContractsGate(root, {});
  assert.equal(gate.status, 'passed');
  assert.equal(gate.contracts, 1);
});

test('specContractsGate não executa comandos com skipProjectCommands (só valida)', async () => {
  const root = await flowProject();
  await catalog(root, 1); // comando falharia se rodasse
  await put(root, 'specs/001-x/contracts.yml', CONTRACT('contract-ct1'));
  const gate = await specContractsGate(root, { skipProjectCommands: true });
  assert.equal(gate.status, 'passed', 'declaração válida; execução pulada');
});

test('specContractsGate advisory nunca reprova', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/quality.yml', 'rules:\n  spec_contracts:\n    mode: advisory\n');
  await put(root, 'specs/001-x/contracts.yml', CONTRACT('nao-existe'));
  const gate = await specContractsGate(root, { skipProjectCommands: true });
  assert.equal(gate.mode, 'advisory');
  assert.equal(gate.status, 'passed');
  assert.ok(gate.advisories.length >= 1);
});
