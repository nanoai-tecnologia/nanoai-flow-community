import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { callTool } from '../src/core/mcp-tools.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-mcp-sandbox-'));

test('MCP lê e escreve arquivos dentro da raiz', async () => {
  const root = await dir();
  await callTool(root, 'nano_write_file', { path: 'docs/a.txt', content: 'ok' });
  const result = await callTool(root, 'nano_read_file', { path: 'docs/a.txt' });
  assert.equal(result.content, 'ok');
  assert.equal(await readFile(path.join(root, 'docs/a.txt'), 'utf8'), 'ok');
});

test('MCP bloqueia path traversal em leitura escrita e listagem', async () => {
  const root = await dir();
  const name = `${path.basename(root)}-outside.txt`;
  const outside = path.join(path.dirname(root), name);
  await writeFile(outside, 'segredo');
  await assert.rejects(() => callTool(root, 'nano_read_file', { path: `../${name}` }), /fora da raiz/);
  await assert.rejects(() => callTool(root, 'nano_write_file', { path: `../${name}`, content: 'x' }), /fora da raiz/);
  await assert.rejects(() => callTool(root, 'nano_list_files', { root: '..' }), /fora da raiz/);
});

test('MCP bloqueia symlink interno apontando para fora', { skip: process.platform === 'win32' }, async () => {
  const root = await dir();
  const outside = await dir();
  await mkdir(path.join(outside, 'data'), { recursive: true });
  await writeFile(path.join(outside, 'data', 'secret.txt'), 'segredo');
  await symlink(path.join(outside, 'data'), path.join(root, 'escape'));
  await assert.rejects(() => callTool(root, 'nano_read_file', { path: 'escape/secret.txt' }), /symlink para fora/);
  await assert.rejects(() => callTool(root, 'nano_write_file', { path: 'escape/new.txt', content: 'x' }), /symlink para fora/);
  await assert.rejects(() => callTool(root, 'nano_list_files', { root: 'escape' }), /symlink para fora/);
});
