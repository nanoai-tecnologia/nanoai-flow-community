import test from 'node:test';
import assert from 'node:assert/strict';
import { pqcGate } from '../src/core/pqc-gate.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// spec 009: the pqc:readiness gate. Advisory by default; enforce opt-in.
// forbid_new judges only the task diff (added lines), never the legacy tree.

test('pqcGate without a policy runs advisory and never fails', async () => {
  const root = await flowProject();
  await put(root, 'src/sign.js', "crypto.generateKeyPairSync('ecdsa')");

  const gate = await pqcGate(root);

  assert.equal(gate.mode, 'advisory');
  assert.equal(gate.status, 'passed');
  assert.deepEqual(gate.violations, []);
});

test('pqcGate enforce fails on a forbidden primitive added in the diff', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/pqc.yml', 'mode: enforce\nforbid_new:\n  - ecdsa\n');
  await put(root, 'src/sign.js', "crypto.generateKeyPairSync('ecdsa')");

  const gate = await pqcGate(root);

  assert.equal(gate.mode, 'enforce');
  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.primitive === 'ecdsa' && v.file === 'src/sign.js'));
  assert.ok(Array.isArray(gate.fix) && gate.fix.length >= 1);
});

test('pqcGate enforce does not flag a forbidden primitive already in the base', async () => {
  const root = await flowProject({ git: false });
  await put(root, 'src/legacy.js', "crypto.generateKeyPairSync('ecdsa')");
  await put(root, '.nano/policies/pqc.yml', 'mode: enforce\nforbid_new:\n  - ecdsa\n');
  initGit(root);

  const gate = await pqcGate(root);

  assert.equal(gate.status, 'passed');
  assert.deepEqual(gate.violations, []);
});

test('pqcGate require_agility flags a hard-coded algorithm in new code', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/pqc.yml', 'mode: enforce\nrequire_agility:\n  enabled: true\n  wrapper_hint: signWith\n');
  await put(root, 'src/hard.js', "crypto.generateKeyPairSync('rsa')");

  const gate = await pqcGate(root);

  assert.equal(gate.status, 'failed');
  assert.ok(gate.violations.some((v) => v.rule === 'pqc-hardcoded' && v.primitive === 'rsa'));
});

test('pqcGate require_agility passes crypto routed through the configured wrapper', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/pqc.yml', 'mode: enforce\nrequire_agility:\n  enabled: true\n  wrapper_hint: signWith\n');
  await put(root, 'src/ok.js', "export const key = signWith('rsa')");

  const gate = await pqcGate(root);

  assert.equal(gate.status, 'passed');
  assert.deepEqual(gate.violations, []);
});

test('pqcGate allow silences a violation and records the reason', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/pqc.yml', ['mode: enforce', 'forbid_new:', '  - ecdsa', 'allow:', '  bridge:', '    file: src/bridge.js', '    primitive: ecdsa', '    reason: ponte temporaria aprovada'].join('\n'));
  await put(root, 'src/bridge.js', "crypto.generateKeyPairSync('ecdsa')");

  const gate = await pqcGate(root);

  assert.equal(gate.status, 'passed');
  assert.deepEqual(gate.violations, []);
  assert.ok(gate.advisories.some((a) => a.primitive === 'ecdsa' && /ponte/.test(a.reason)));
});
