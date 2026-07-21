import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createBaseline } from '../src/core/checks.js';
import { listFiles } from '../src/core/fs.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-baseline-'));

function hugeFunction(name) {
  const body = Array.from({ length: 30 }, (_, index) => `  const x${index} = ${index};`).join('\n');
  return `function ${name}() {\n${body}\n}\n`;
}

async function baselineScenario() {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'project:\n  name: x\n');
  await writeFile(path.join(root, '.nano', 'commands.yml'), 'commands: {}\n');
  await writeFile(path.join(root, 'big.js'), hugeFunction('huge'));
  const first = await createBaseline(root);
  const accepted = JSON.parse(await readFile(first.file, 'utf8')).accepted;
  await writeFile(path.join(root, 'big2.js'), hugeFunction('huge2'));
  return { first, accepted, second: await createBaseline(root) };
}

test('baseline recriado preserva exceções aceitas e adiciona novas', async () => {
  const { first, accepted, second } = await baselineScenario();
  const current = JSON.parse(await readFile(second.file, 'utf8')).accepted;
  for (const signature of accepted) assert.ok(current.includes(signature), `assinatura antiga perdida: ${signature}`);
  assert.ok(first.count >= 1);
  assert.ok(second.count > first.count);
});

test('listFiles ignora dependências em vendor', async () => {
  const root = await dir();
  await mkdir(path.join(root, 'vendor/lib'), { recursive: true });
  await writeFile(path.join(root, 'vendor/lib/dep.php'), '<?php\n');
  await writeFile(path.join(root, 'app.js'), 'export const a = 1;\n');
  const files = (await listFiles(root)).map((file) => path.relative(root, file));
  assert.ok(files.includes('app.js'));
  assert.ok(!files.some((file) => file.includes('vendor')));
});
