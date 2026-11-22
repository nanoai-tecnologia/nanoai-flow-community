import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { toolList, callTool, dispatch } from '../src/core/mcp.js';
import { buildManifest } from '../src/core/manifest.js';
import { sync } from '../src/core/sync.js';
import { initProject } from '../src/core/init.js';
import { readBase, writeBase } from '../src/core/merge3.js';
import { gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-compat-'));

async function gitProject() {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await initProject(root, { ide: 'all' });
  return root;
}

test('nomes de tools MCP são compatíveis com Claude Code, Codex e VSCode (sem pontos)', () => {
  const pattern = /^[a-zA-Z0-9_-]{1,64}$/;
  for (const tool of toolList()) {
    assert.match(tool.name, pattern, `${tool.name}: nome inválido para clients MCP estritos`);
  }
});

test('callTool aceita alias legado com ponto (nano.x → nano_x)', async () => {
  const root = await dir();
  const legacy = await callTool(root, 'nano.inspect_project');
  const current = await callTool(root, 'nano_inspect_project');
  assert.deepEqual(Object.keys(legacy).sort(), Object.keys(current).sort());
});

test('initialize negocia protocolVersion do cliente quando suportada', async () => {
  const older = await dispatch('.', { method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(older.protocolVersion, '2025-03-26');
  const unknown = await dispatch('.', { method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  assert.equal(unknown.protocolVersion, '2025-06-18');
  const missing = await dispatch('.', { method: 'initialize', params: {} });
  assert.equal(missing.protocolVersion, '2025-06-18');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(missing.serverInfo, { name: 'nano-flow', version: pkg.version }, 'serverInfo segue a versão do package.json');
});

test('tools/call com erro de execução retorna isError, não erro de protocolo', async () => {
  const result = await dispatch('.', { method: 'tools/call', params: { name: 'nano_run_command', arguments: {} } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /obrigat/);
});

test('ping responde vazio (keepalive de clients MCP)', async () => {
  assert.deepEqual(await dispatch('.', { method: 'ping' }), {});
});

test('manifesto inclui somente config MCP neutra por padrão', () => {
  const manifest = buildManifest({ name: 'x', type: 'custom', profile: 'strict', language: 'js', framework: 'custom', packageManager: 'npm', scm: 'local', ci: 'local' });
  const generic = manifest.find((entry) => entry.file === '.mcp.json');
  assert.ok(generic, 'faltou .mcp.json no manifesto');
  const parsed = JSON.parse(generic.content);
  assert.equal(parsed.mcpServers['nano-flow'].command, 'nanoctl');
});

test('manifesto não provisiona configuração de host específico implicitamente', () => {
  const manifest = buildManifest({ name: 'x', type: 'custom', profile: 'strict', language: 'js', framework: 'custom', packageManager: 'npm', scm: 'local', ci: 'local' });
  assert.equal(manifest.some((entry) => entry.file.startsWith('.codex/')), false);
  assert.equal(manifest.some((entry) => entry.file.startsWith('.vscode/')), false);
});

test('sync não regrava base de arquivos em conflito não aplicados', async () => {
  const root = await gitProject();
  const rel = 'squad/dod.md';
  const oldBase = '# DoD\nlinha unica\n';
  await writeBase(root, rel, oldBase);
  await writeFile(path.join(root, rel), '# DoD\nMUDANCA DO USUARIO\n');
  const report = await sync(root, { apply: true });
  assert.ok(report.conflicts.includes(rel), JSON.stringify(report));
  assert.equal(await readBase(root, rel), oldBase, 'base do conflito foi regravada — 3-way futuro quebraria');
  assert.match(await readFile(path.join(root, rel), 'utf8'), /MUDANCA DO USUARIO/);
});

test('regras emitidas referenciam nomes reais das tools (nano_*)', async () => {
  const root = await gitProject();
  const rules = await readFile(path.join(root, 'CLAUDE.md'), 'utf8');
  assert.match(rules, /nano_inspect/);
  assert.doesNotMatch(rules, /`nano\.[a-z_]+`/, 'regras ainda citam nomes com ponto que não existem no server');
});
