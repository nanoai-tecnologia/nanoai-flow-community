import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanCrypto, cryptoInventory, renderInventory, inspectPqc } from '../src/core/pqc.js';
import { initGit } from './flow-fixture.js';

// spec 009: crypto inventory for PQC-readiness. scanCrypto is the pure core:
// given file contents and detectors, classify public-key usage by role/status.

test('scanCrypto classifies public-key primitives by role and status', () => {
  const files = [
    { path: 'sign.js', content: "crypto.generateKeyPairSync('rsa', { modulusLength: 3072 })", source: 'code' },
    { path: 'kex.js', content: "const ecdh = crypto.createECDH('prime256v1')", source: 'code' },
    { path: 'x.js', content: "crypto.generateKeyPairSync('x25519')", source: 'code' },
    { path: 'pq.js', content: "const ct = mlkem.encapsulate(pub) // ML-KEM-768", source: 'code' }
  ];

  const result = scanCrypto(files);
  const byPrimitive = Object.fromEntries(result.inventory.map((entry) => [entry.primitive, entry]));

  assert.equal(byPrimitive.rsa.role, 'signature');
  assert.equal(byPrimitive.rsa.status, 'quantum-vulnerable');
  assert.equal(byPrimitive.ecdh.role, 'key-exchange');
  assert.equal(byPrimitive.ecdh.status, 'quantum-vulnerable');
  assert.equal(byPrimitive.x25519.role, 'key-exchange');
  assert.equal(byPrimitive.x25519.status, 'quantum-vulnerable');
  assert.equal(byPrimitive['ml-kem'].role, 'key-encapsulation');
  assert.equal(byPrimitive['ml-kem'].status, 'pqc');

  assert.equal(result.counts.byStatus['quantum-vulnerable'], 3);
  assert.equal(result.counts.byStatus.pqc, 1);
});

test('cryptoInventory reads project files offline with root-relative forward-slash paths', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-pqc-'));
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await writeFile(path.join(dir, 'src', 'sign.js'), "crypto.generateKeyPairSync('rsa', { modulusLength: 3072 })");
  await writeFile(path.join(dir, 'src', 'kex.js'), "const ecdh = crypto.createECDH('prime256v1')");

  const result = await cryptoInventory(dir, { visible: null });
  const files = result.inventory.map((entry) => entry.file).sort();

  assert.deepEqual(files, ['src/kex.js', 'src/sign.js']);
  assert.ok(result.inventory.every((entry) => entry.line >= 1));
});

test('cryptoInventory on a project without public-key crypto returns an empty inventory', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-pqc-'));
  await writeFile(path.join(dir, 'app.js'), "console.log('no crypto here')");

  const result = await cryptoInventory(dir, { visible: null });

  assert.equal(result.inventory.length, 0);
  assert.deepEqual(result.counts.byStatus, {});
});

test('cryptoInventory scans code files, ignores prose docs', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-pqc-'));
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await writeFile(path.join(dir, 'src', 'a.js'), "crypto.createECDH('prime256v1')");
  await writeFile(path.join(dir, 'notes.md'), 'We should migrate ECDH and ML-KEM someday.');

  const result = await cryptoInventory(dir, { visible: null });
  const files = result.inventory.map((entry) => entry.file);

  assert.deepEqual(files, ['src/a.js']);
});

test('cryptoInventory marks manifest matches as dependency source', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-pqc-'));
  await writeFile(path.join(dir, 'requirements.txt'), 'ecdsa==0.19.0\n');

  const result = await cryptoInventory(dir, { visible: null });

  assert.equal(result.inventory.length, 1);
  assert.equal(result.inventory[0].source, 'dependency');
  assert.equal(result.inventory[0].primitive, 'ecdsa');
});

test('renderInventory groups by status, shows file:line, and summarizes roles', () => {
  const result = scanCrypto([
    { path: 'sign.js', content: "crypto.generateKeyPairSync('rsa')", source: 'code' },
    { path: 'kex.js', content: "crypto.createECDH('prime256v1')", source: 'code' }
  ]);

  const text = renderInventory(result);

  assert.match(text, /quantum-vulnerable \(2\)/);
  assert.match(text, /kex\.js:1 ecdh \[key-exchange\]/);
  assert.match(text, /signature: 1/);
  assert.match(text, /key-exchange: 1/);
});

test('renderInventory on an empty inventory reports no public-key crypto', () => {
  const text = renderInventory({ pqcInventoryVersion: '1.0', inventory: [], counts: { byRole: {}, byStatus: {} } });

  assert.match(text, /nenhum primitivo de chave p[úu]blica/i);
});

test('inspectPqc renders text by default and raw json on demand', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-pqc-'));
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await writeFile(path.join(dir, 'src', 'a.js'), "crypto.createECDH('prime256v1')");
  initGit(dir);

  const text = await inspectPqc(dir);
  const json = await inspectPqc(dir, { json: true });

  assert.match(text, /ecdh/);
  assert.equal(json.pqcInventoryVersion, '1.0');
  assert.ok(json.inventory.some((entry) => entry.primitive === 'ecdh'));
});
