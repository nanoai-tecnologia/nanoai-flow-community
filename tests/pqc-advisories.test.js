import test from 'node:test';
import assert from 'node:assert/strict';
import { pqcAdvisories } from '../src/core/pqc-advisories.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// spec 009 CA-DOCTOR: the doctor surfaces PQC advisories (out of the score).

test('pqcAdvisories flags vulnerable key-exchange and hard-coded crypto', async () => {
  const root = await flowProject({ git: false });
  await put(root, 'src/kex.js', "crypto.createECDH('prime256v1')");
  initGit(root);

  const advisories = await pqcAdvisories(root);

  assert.ok(advisories.some((a) => a.id === 'pqc-vulnerable-kex'));
  assert.ok(advisories.some((a) => a.id === 'pqc-hardcoded'));
  assert.ok(advisories.every((a) => a.message && a.fix));
});

test('pqcAdvisories is empty when there is no public-key crypto', async () => {
  const root = await flowProject();

  assert.deepEqual(await pqcAdvisories(root), []);
});
