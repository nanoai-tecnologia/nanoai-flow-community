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
import { inspectProject } from '../src/core/inspect.js';
import { listFiles, readText, writeText } from '../src/core/fs.js';
import { resolveProjectPathSafe } from '../src/core/path-sandbox.js';
import { listCommands } from '../src/core/commands.js';
import { detectProject } from '../src/core/detect.js';
import { renderHelp } from '../src/core/capabilities.js';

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
  assert.equal(providerCapabilities('local').mode, 'local');
  assert.equal(providerCapabilities('github', true).pipelines, true);
});

// Core behind the routing tests moved to mcp.test.js (callTool) and
// parity.test.js (main).

test('inspectProject e listFiles enxergam o projeto', async () => {
  const dir = await projectWith(CATALOG);
  assert.equal((await inspectProject(dir)).hasNano, true);
  assert.ok((await listFiles(dir)).length >= 1);
});

test('escrita e leitura confinadas à raiz fazem roundtrip', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-io-'));
  await writeText(await resolveProjectPathSafe(dir, 'nota.txt'), 'conteúdo');
  assert.equal(await readText(await resolveProjectPathSafe(dir, 'nota.txt')), 'conteúdo');
});

test('help global lista comandos, transporte e códigos de saída', () => {
  const help = renderHelp();
  for (const text of ['Commands:', 'mcp', 'runtime start', 'Exit codes']) assert.ok(help.includes(text), text);
});

test('detect e commands list leem o próprio repositório', async () => {
  const project = await detectProject(process.cwd());
  assert.equal(project.hasNano, true);
  assert.ok((await listCommands(process.cwd())).check, 'catálogo sem check');
});
