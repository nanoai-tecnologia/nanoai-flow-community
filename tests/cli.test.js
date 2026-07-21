import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/nanoctl.js', import.meta.url));

async function writeOperationalContracts(root) {
  await writeFile(path.join(root, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(root, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem processo de runtime.\n');
}

test('check falho retorna exit code 1', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-cli-'));
  await assert.rejects(
    run(process.execPath, [bin, 'check', '--skip-project-commands'], { cwd: dir }),
    (error) => error.code === 1
  );
});

test('check ok retorna exit code 0 e status passed', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-cli-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'name: x\n');
  await writeOperationalContracts(dir);
  const { stdout } = await run(process.execPath, [bin, 'check', '--skip-project-commands'], { cwd: dir });
  assert.match(stdout, /"status": "passed"/);
});

test('receipt falho retorna exit code 1', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-cli-'));
  await assert.rejects(
    run(process.execPath, [bin, 'receipt', '--skip-project-commands'], { cwd: dir }),
    (error) => error.code === 1
  );
});
