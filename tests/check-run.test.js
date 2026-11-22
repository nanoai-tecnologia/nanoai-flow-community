import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCheck } from '../src/core/checks.js';

// The gate tests run runGates alone (checks.test.js, check-fast.test.js);
// this pins that the whole `check` (capability reports + gates) also passes on
// a minimal valid project
// and puts the capability entries first, as before the split.
test('runCheck completo passa num projeto mínimo válido e lista as capacidades antes dos gates', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-fast-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(dir, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(dir, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem processo de runtime.\n');
  const result = await runCheck(dir, { skipProjectCommands: true });
  assert.equal(result.status, 'passed');
  const names = result.checks.map((check) => check.name);
  assert.deepEqual(names.slice(0, 5), ['capability:doctor', 'capability:oracle', 'capability:trace', 'capability:accept', 'capability:observability']);
  assert.ok(names.includes('nano:project') && names.includes('static:function-lines'));
  assert.ok(result.capabilities.doctor && result.capabilities.accept);
});
