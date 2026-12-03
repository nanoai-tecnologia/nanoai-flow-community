import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { depsVerify, depsGate } from '../src/core/deps-verify.js';

// Spec 008 (09-1): deps:verify compares package.json against the lockfile;
// an unresolved (hallucinated) or unpinned dependency fails, offline.

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-deps-'));
const write = (root, rel, obj) => writeFile(path.join(root, rel), JSON.stringify(obj));
const lock = (names) => ({ lockfileVersion: 3, packages: Object.fromEntries(names.map((n) => [`node_modules/${n}`, { version: '1.0.0' }])) });

test('sem lockfile: skipped com motivo (não dá para verificar)', async () => {
  const root = await dir();
  await write(root, 'package.json', { dependencies: { left: '^1.0.0' } });
  assert.deepEqual((await depsVerify(root)).status, 'skipped');
});

test('toda dep resolvida e fixada: passa', async () => {
  const root = await dir();
  await write(root, 'package.json', { dependencies: { a: '^1.0.0' }, devDependencies: { b: '~2.0.0' } });
  await write(root, 'package-lock.json', lock(['a', 'b']));
  const r = await depsVerify(root);
  assert.deepEqual([r.status, r.checked], ['passed', 2]);
});

test('dep ausente do lockfile (alucinada) reprova com fix', async () => {
  const root = await dir();
  await write(root, 'package.json', { dependencies: { a: '^1.0.0', requests: '^9.9.9' } });
  await write(root, 'package-lock.json', lock(['a']));
  const r = await depsVerify(root);
  assert.equal(r.status, 'failed');
  assert.deepEqual(r.findings.map((f) => [f.name, f.kind]), [['requests', 'não resolvido no lockfile']]);
  assert.match(r.fix[0], /confirme o nome no registro/);
});

test('versão não fixada (latest/*) reprova; file:/workspace: são ignorados', async () => {
  const root = await dir();
  await write(root, 'package.json', { dependencies: { a: 'latest', b: '*', c: 'file:../c', d: '^1.0.0' } });
  await write(root, 'package-lock.json', lock(['a', 'b', 'd']));
  const r = await depsVerify(root);
  assert.deepEqual(r.findings.map((f) => f.name).sort(), ['a', 'b']);
  const gate = await depsGate(root);
  assert.deepEqual([gate.name, gate.status], ['security:deps-verify', 'failed']);
});

test('scoped e aninhado no lockfile contam como resolvidos', async () => {
  const root = await dir();
  await write(root, 'package.json', { dependencies: { '@scope/pkg': '^1.0.0' } });
  await writeFile(path.join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/x/node_modules/@scope/pkg': { version: '1.0.0' } } }));
  assert.equal((await depsVerify(root)).status, 'passed');
});
