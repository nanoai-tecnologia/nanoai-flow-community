import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { configDigest, writeConfigLock, lockGate, mcpVersionGate } from '../src/core/config-lock.js';
import { emit } from '../src/core/emitters.js';

// Spec 008 (08-6, RF-SUP-4): a lockfile pins the emitted config by SHA-256 plus
// the declared MCP servers; the gate fails on drift or an unpinned MCP version.

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-lock-'));
const mcp = (root, servers) => writeFile(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: servers }));

async function seeded() {
  const root = await dir();
  await mkdir(path.join(root, '.nano', 'model'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'model', 'rules.md'), '# Regras\n\nUma regra.\n');
  return root;
}

test('digest é determinístico e cobre arquivos emitidos', async () => {
  const root = await seeded();
  const a = await configDigest(root);
  const b = await configDigest(root);
  assert.deepEqual(a, b);
  assert.ok(Object.keys(a.files).length > 0);
});

test('emit escreve o lockfile e o gate passa logo após', async () => {
  const root = await seeded();
  const result = await emit(root, { ide: 'claude' });
  assert.ok(result.lock && result.lock.files > 0);
  assert.equal((await lockGate(root, {})).status, 'passed');
});

test('mudar rules.md sem relock reprova o gate', async () => {
  const root = await seeded();
  await emit(root, { ide: 'claude' });
  await writeFile(path.join(root, '.nano', 'model', 'rules.md'), '# Regras\n\nOutra regra injetada.\n');
  const gate = await lockGate(root, {});
  assert.equal(gate.status, 'failed');
  assert.ok(gate.findings.some((f) => f.kind.includes('mudou')));
});

test('sem lockfile: gate passa com motivo (nada a conferir)', async () => {
  const root = await seeded();
  const gate = await lockGate(root, {});
  assert.equal(gate.status, 'passed');
  assert.match(gate.message, /config\.lock/);
});

test('lockfile ilegível reprova', async () => {
  const root = await seeded();
  await writeConfigLock(root);
  await writeFile(path.join(root, '.nano', 'config.lock'), '{ not json');
  assert.equal((await lockGate(root, {})).status, 'failed');
});

test('regra desligada: gate passa sem conferir', async () => {
  const root = await seeded();
  await emit(root, { ide: 'claude' });
  await writeFile(path.join(root, '.nano', 'model', 'rules.md'), '# Outra\n');
  const quality = { rules: { context_lockfile: false } };
  assert.equal((await lockGate(root, quality)).status, 'passed');
});

test('mcp-version: npx sem versão fixa reprova; pinado e binário local passam', async () => {
  const root = await dir();
  await mcp(root, {
    good: { command: 'npx', args: ['-y', 'some-mcp@1.2.3'] },
    local: { command: 'nanoctl', args: ['mcp'] },
    url: { url: 'https://example.com/mcp' },
    bad: { command: 'npx', args: ['-y', 'other-mcp@latest'] },
    bare: { command: 'npx', args: ['-y', 'loose-mcp'] }
  });
  const gate = await mcpVersionGate(root, {});
  assert.equal(gate.status, 'failed');
  const flagged = gate.findings.map((f) => f.server).sort();
  assert.deepEqual(flagged, ['bad', 'bare']);
});

test('mcp-version: sem .mcp.json passa', async () => {
  const root = await dir();
  assert.equal((await mcpVersionGate(root, {})).status, 'passed');
});
