import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { toolPermissionGate } from '../src/core/governance.js';
import { runGates } from '../src/core/gates.js';
import { assess } from '../src/core/assess.js';
import { flowProject, put } from './flow-fixture.js';

const OFF = { rules: { tool_permission: { enabled: false } } };
const ON = { rules: { tool_permission: { enabled: true } } };

async function dir() {
  return mkdtemp(path.join(tmpdir(), 'nano-toolperm-'));
}

async function agent(root, name, body) {
  await mkdir(path.join(root, '.nano/agents'), { recursive: true });
  await writeFile(path.join(root, '.nano/agents', name), body);
}

// CA-1
test('regra OFF: gate passa como no-op sem ler agentes', async () => {
  const root = await dir();
  await agent(root, 'dev.yml', 'role: dev\n'); // sem allowed_tools, mas regra OFF
  const gate = await toolPermissionGate(root, OFF);
  assert.deepEqual(gate, { name: 'agents:tool-permission', status: 'passed' });
});

// CA-2
test('regra ON: agente sem allowed_tools reprova', async () => {
  const root = await dir();
  await agent(root, 'dev.yml', 'role: dev\nallowed_paths:\n  - "**"\n');
  const gate = await toolPermissionGate(root, ON);
  assert.equal(gate.status, 'failed');
  assert.equal(gate.findings[0].file, 'dev.yml');
  assert.match(gate.findings[0].message, /allowed_tools/);
});

// CA-3
test('regra ON: agente com allowed_tools sem overlap passa', async () => {
  const root = await dir();
  await agent(root, 'dev.yml', 'role: dev\nallowed_tools:\n  - read\n  - edit\nforbidden_tools:\n  - shell\n');
  const gate = await toolPermissionGate(root, ON);
  assert.equal(gate.status, 'passed');
});

// CA-4
test('regra ON: tool em allowed_tools e forbidden_tools reprova', async () => {
  const root = await dir();
  await agent(root, 'dev.yml', 'role: dev\nallowed_tools:\n  - read\n  - shell\nforbidden_tools:\n  - shell\n');
  const gate = await toolPermissionGate(root, ON);
  assert.equal(gate.status, 'failed');
  assert.match(gate.findings[0].message, /shell/);
});

// CA-5
test('regra ON: sem diretório .nano/agents passa', async () => {
  const root = await dir();
  const gate = await toolPermissionGate(root, ON);
  assert.deepEqual(gate, { name: 'agents:tool-permission', status: 'passed' });
});

// CA-7: gate enfileirado no pipeline de check
test('runGates inclui agents:tool-permission (OFF passa, ON com agente ruim reprova)', async () => {
  const off = await flowProject();
  const resultOff = await runGates(off, { skipProjectCommands: true });
  const checkOff = resultOff.checks.find((c) => c.name === 'agents:tool-permission');
  assert.ok(checkOff, 'gate deve aparecer no resultado');
  assert.equal(checkOff.status, 'passed');

  const on = await flowProject();
  await put(on, '.nano/policies/architecture.yml', 'rules:\n  tool_permission:\n    enabled: true\n');
  await put(on, '.nano/agents/dev.yml', 'role: dev\nallowed_paths:\n  - "**"\n');
  const resultOn = await runGates(on, { skipProjectCommands: true });
  assert.equal(resultOn.checks.find((c) => c.name === 'agents:tool-permission').status, 'failed');
});

// CA-6: assess marca severidade high
test('assess classifica agents:tool-permission como high', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/architecture.yml', 'rules:\n  tool_permission:\n    enabled: true\n');
  await put(root, '.nano/agents/dev.yml', 'role: dev\nallowed_paths:\n  - "**"\n');
  const report = await assess(root, { write: false });
  const item = report.items.find((i) => i.kind === 'gate' && i.item.startsWith('agents:tool-permission'));
  assert.ok(item, 'item do gate deve existir no assess');
  assert.equal(item.severity, 'high');
});
