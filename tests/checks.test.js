import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCheck } from '../src/core/checks.js';

async function writeOperationalContracts(root) {
  await writeFile(path.join(root, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(root, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem processo de runtime.\n');
}

test('runCheck falha sem .nano/project.yml', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-check-'));
  const result = await runCheck(dir, { skipProjectCommands: true });
  assert.equal(result.status, 'failed');
  const nano = result.checks.find((check) => check.name === 'nano:project');
  assert.equal(nano.status, 'failed');
});

test('runCheck passa com .nano/project.yml presente', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-check-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'name: x\n');
  await writeOperationalContracts(dir);
  const result = await runCheck(dir, { skipProjectCommands: true });
  assert.equal(result.status, 'passed');
});

test('runCheck reprova função acima do limite de linhas', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-check-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'name: x\n');
  await writeOperationalContracts(dir);
  const body = Array.from({ length: 30 }, (_, i) => `  const x${i} = ${i};`).join('\n');
  await writeFile(path.join(dir, 'big.js'), `function huge() {\n${body}\n}\n`);
  const result = await runCheck(dir, { skipProjectCommands: true });
  assert.equal(result.status, 'failed');
  const fn = result.checks.find((check) => check.name === 'static:function-lines');
  assert.equal(fn.status, 'failed');
});
