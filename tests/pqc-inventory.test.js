import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanCrypto, cryptoInventory } from '../src/core/pqc.js';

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
