import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dependencyState, buildSbom, writeSbom, sbomGate } from '../src/core/sbom.js';

const LOCK = {
  name: 'demo', version: '1.0.0', lockfileVersion: 3,
  packages: {
    '': { name: 'demo', version: '1.0.0' },
    'node_modules/left-pad': { version: '1.3.0' },
    'node_modules/@scope/util': { version: '2.1.0' }
  }
};

async function proj(withLock = true) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-sbom-'));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0' }));
  if (withLock) await writeFile(path.join(root, 'package-lock.json'), JSON.stringify(LOCK));
  return root;
}

test('dependencyState lista pacotes do lockfile e dá digest estável', async () => {
  const root = await proj();
  const state = await dependencyState(root);
  assert.equal(state.count, 2);
  assert.deepEqual(state.packages.map((p) => p.name), ['@scope/util', 'left-pad']);
  assert.match(state.digest, /^[0-9a-f]{64}$/);
  assert.equal((await dependencyState(root)).digest, state.digest); // determinístico
});

test('dependencyState é null sem lockfile', async () => {
  const root = await proj(false);
  assert.equal(await dependencyState(root), null);
});

test('buildSbom emite CycloneDX 1.5 com componentes e purl', async () => {
  const root = await proj();
  const bom = await buildSbom(root);
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.5');
  assert.equal(bom.components.length, 2);
  const scoped = bom.components.find((c) => c.name === '@scope/util');
  assert.equal(scoped.purl, 'pkg:npm/%40scope/util@2.1.0');
  assert.equal(bom.metadata.properties[0].name, 'nano:lockfileDigest');
  const again = await buildSbom(root);
  assert.equal(JSON.stringify(bom), JSON.stringify(again)); // byte-estável
});

test('sbomGate: sem lockfile passa', async () => {
  const root = await proj(false);
  assert.equal((await sbomGate(root)).status, 'passed');
});

test('sbomGate: lockfile sem sbom passa com aviso', async () => {
  const root = await proj();
  const gate = await sbomGate(root);
  assert.equal(gate.status, 'passed');
  assert.match(gate.message, /nanoctl sbom/);
});

test('sbomGate: sbom atual passa, sbom defasado reprova', async () => {
  const root = await proj();
  await writeSbom(root);
  assert.equal((await sbomGate(root)).status, 'passed');

  // muda o conjunto de dependências sem regerar o sbom
  await writeFile(path.join(root, 'package-lock.json'), JSON.stringify({
    ...LOCK, packages: { ...LOCK.packages, 'node_modules/new-dep': { version: '9.9.9' } }
  }));
  const stale = await sbomGate(root);
  assert.equal(stale.status, 'failed');
  assert.match(stale.message, /desatualizado/);
});

test('sbomGate: regra OFF vira no-op', async () => {
  const root = await proj();
  const gate = await sbomGate(root, { rules: { sbom: { enabled: false } } });
  assert.deepEqual(gate, { name: 'supply-chain:sbom', status: 'passed' });
});
