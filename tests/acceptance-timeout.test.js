import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAcceptanceCommand } from '../src/core/acceptance-runner.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-timeout-'));

test('acceptance runner classifica timeout separado de falha', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  const yaml = 'commands:\n  slow:\n    command: node -e "setTimeout(() => {}, 5000)"\n    safe: true\n    timeout_seconds: 1\n';
  await writeFile(path.join(root, '.nano', 'commands.yml'), yaml);
  const result = await runAcceptanceCommand(root, 'slow');
  assert.equal(result.status, 'timeout');
  assert.equal(result.timedOut, true);
  assert.equal(result.ok, false);
});
