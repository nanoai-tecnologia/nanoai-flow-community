import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { flattenCommand, assertRunnable, getCommand } from '../src/core/commands.js';
import { runCommand } from '../src/core/runner.js';
import { renderCi } from '../src/core/ci.js';
import { decomposeWorkItem } from '../src/core/work-items.js';
import { providerCapabilities } from '../src/core/scm.js';
import { callTool } from '../src/core/mcp.js';
import { main } from '../src/cli/main.js';

const CATALOG = `commands:
  echo:
    description: eco
    command: node -e "console.log('oi')"
    safe: true
  fail:
    description: falha
    command: node -e "process.exit(3)"
    safe: true
  transient:
    description: falha transitória uma vez
    command: node -e "const fs=require('fs'); const p='.retry-once'; if (!fs.existsSync(p)) { fs.writeFileSync(p,'1'); console.error('Error: spawn EPERM'); process.exit(1) } console.log('recuperado')"
    safe: true
  transient_access:
    description: acesso negado localizado uma vez
    command: node -e "const fs=require('fs'); const p='.retry-access'; if (!fs.existsSync(p)) { fs.writeFileSync(p,'1'); console.error('Acesso negado.'); process.exit(1) } console.log('recuperado')"
    safe: true
  both:
    description: composto
    composed_of:
      - echo
      - fail
`;

async function projectWith(commandsYml) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-unit-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'commands.yml'), commandsYml);
  return dir;
}

test('runCommand executa comando do catálogo', async () => {
  const dir = await projectWith(CATALOG);
  const result = await runCommand(dir, 'echo');
  assert.equal(result.ok, true);
  assert.match(result.stdout, /oi/);
});

test('runCommand composto para na primeira falha', async () => {
  const dir = await projectWith(CATALOG);
  const result = await runCommand(dir, 'both');
  assert.equal(result.ok, false);
  assert.equal(result.results.at(-1).name, 'fail');
});

test('runCommand repete somente falha transitória explícita de subprocesso', async () => {
  const dir = await projectWith(CATALOG);
  const result = await runCommand(dir, 'transient');
  assert.equal(result.ok, true);
  assert.match(result.stdout, /recuperado/);
});

test('runCommand reconhece acesso negado localizado como transitório', async () => {
  const dir = await projectWith(CATALOG);
  const result = await runCommand(dir, 'transient_access');
  assert.equal(result.ok, true);
  assert.match(result.stdout, /recuperado/);
});

test('runCommand rejeita comando desconhecido', async () => {
  const dir = await projectWith(CATALOG);
  await assert.rejects(() => runCommand(dir, 'nope'), /Unknown command/);
});

test('assertRunnable bloqueia destrutivo e aprovação pendente', () => {
  assert.throws(() => assertRunnable({ command: 'x', destructive: true }), /destructive/);
  assert.throws(() => assertRunnable({ command: 'x', requires_approval: true }), /approval/);
  assert.throws(() => assertRunnable({}), /no shell command/);
});

test('flattenCommand detecta ciclo', () => {
  const commands = { a: { composed_of: ['b'] }, b: { composed_of: ['a'] } };
  assert.throws(() => flattenCommand(commands, 'a'), /Circular/);
});

test('getCommand erro claro para comando inexistente', async () => {
  const dir = await projectWith(CATALOG);
  await assert.rejects(() => getCommand(dir, 'nope'), /not found/);
});

test('renderCi cobre os quatro providers', () => {
  assert.match(renderCi('github-actions').path, /workflows/);
  assert.match(renderCi('gitlab-ci').path, /gitlab-ci/);
  assert.match(renderCi('bitbucket-pipelines').path, /bitbucket/);
  assert.match(renderCi('local').path, /local-check/);
});

test('decomposeWorkItem gera as 6 partes padrão', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-wi-'));
  const items = await decomposeWorkItem(dir, 'WI-123 minha feature');
  assert.equal(items.length, 6);
  assert.match(items[0].title, /minha feature: contrato/);
});

test('providerCapabilities distingue local de remoto', () => {
  assert.equal(providerCapabilities('local').mode, 'local-first');
  assert.equal(providerCapabilities('github').pipelines, true);
});

test('callTool inspect_project e list_files funcionam', async () => {
  const dir = await projectWith(CATALOG);
  const project = await callTool(dir, 'nano.inspect_project');
  assert.equal(project.hasNano, true);
  const files = await callTool(dir, 'nano.list_files', {});
  assert.ok(files.files.length >= 1);
});

test('callTool write_file e read_file fazem roundtrip', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-io-'));
  const file = path.join(dir, 'nota.txt');
  await callTool(dir, 'nano.write_file', { path: file, content: 'conteúdo' });
  const read = await callTool(dir, 'nano.read_file', { path: file });
  assert.equal(read.content, 'conteúdo');
});

test('main cobre help, detect, doctor e commands list', async () => {
  await main([]);
  await main(['detect']);
  await main(['doctor']);
  await main(['commands', 'list']);
});

test('main lança erro para comando desconhecido', async () => {
  await assert.rejects(() => main(['xablau']), /Unknown command/);
});
