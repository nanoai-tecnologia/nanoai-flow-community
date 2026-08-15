import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bench } from '../src/core/bench.js';
import { logOverride, overrideStats } from '../src/core/overrides.js';
import { generateReceipt } from '../src/core/receipt.js';
import { emit } from '../src/core/emitters.js';
import { callTool } from '../src/core/mcp.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-meas-'));

test('BENCH.md inclui protocolo cego: juiz ≠ autor, anonimização e n mínimo', async () => {
  const root = await dir();
  await bench(root);
  const md = await readFile(path.join(root, 'BENCH.md'), 'utf8');
  assert.match(md, /Protocolo cego/i);
  assert.match(md, /juiz.*(≠|diferente|não).*autor/i);
  assert.match(md, /anonimiz/i);
  assert.match(md, /bench-campanhas\.md/);
  assert.match(md, /override/i);
});

test('override add grava evento e stats calcula taxa sobre receipts', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano', 'receipts', '2026-01-01T00-00-00-000Z'), { recursive: true });
  await mkdir(path.join(root, '.nano', 'receipts', '2026-01-02T00-00-00-000Z'), { recursive: true });
  await logOverride(root, 'resumo do agente reescrito à mão');
  const stats = await overrideStats(root);
  assert.equal(stats.overrides, 1);
  assert.equal(stats.receipts, 2);
  assert.equal(stats.rate, 0.5);
});

test('receipt persiste força do oráculo como sinal de fitness agregável', async () => {
  const root = await dir();
  const check = { status: 'passed', projectCommandsRun: true, checks: [], capabilities: { oracle: { score: 40, missing: ['e2e smoke'] } } };
  const { dir: receiptDir } = await generateReceipt(root, { check });
  const summary = JSON.parse(await readFile(path.join(receiptDir, 'summary.json'), 'utf8'));
  assert.equal(summary.capabilities.oracle.score, 40);
});

test('overrideStats sem receipts não divide por zero', async () => {
  const root = await dir();
  const stats = await overrideStats(root);
  assert.equal(stats.overrides, 0);
  assert.equal(stats.receipts, 0);
  assert.equal(stats.rate, null);
});

test('tool MCP nano_log_override registra e devolve stats', async () => {
  const root = await dir();
  const result = await callTool(root, 'nano_log_override', { note: 'correção manual do relatório' });
  assert.equal(result.overrides, 1);
  const history = await readFile(path.join(root, '.nano', 'history.jsonl'), 'utf8');
  assert.match(history, /correção manual/);
});

test('skill sem frontmatter é emitida com frontmatter name+description', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano', 'model', 'skills'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'model', 'skills', 'deploy.md'), '# Deploy\n\nComo fazer deploy seguro do projeto.\n');
  await writeFile(path.join(root, 'CLAUDE.md'), 'x');
  await emit(root, { ide: 'claude' });
  const skill = await readFile(path.join(root, '.claude', 'skills', 'deploy', 'SKILL.md'), 'utf8');
  assert.ok(skill.startsWith('---\n'), 'faltou frontmatter');
  assert.match(skill, /name: deploy/);
  assert.match(skill, /description: .*deploy seguro/i);
  assert.match(skill, /Como fazer deploy seguro/);
});

test('skill com frontmatter próprio passa intacta', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano', 'model', 'skills'), { recursive: true });
  const body = '---\nname: custom\ndescription: já rica\nallowed-tools: Read\n---\n\nCorpo.\n';
  await writeFile(path.join(root, '.nano', 'model', 'skills', 'custom.md'), body);
  await writeFile(path.join(root, 'CLAUDE.md'), 'x');
  await emit(root, { ide: 'claude' });
  const skill = await readFile(path.join(root, '.claude', 'skills', 'custom', 'SKILL.md'), 'utf8');
  assert.equal(skill, body);
});

test('emit é determinístico byte a byte: segunda emissão não muda nada', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano', 'model', 'skills'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'model', 'skills', 'deploy.md'), '# Deploy\n\nComo fazer deploy.\n');
  await emit(root, { ide: 'all' });
  const claude = await readFile(path.join(root, 'CLAUDE.md'), 'utf8');
  const second = await emit(root, { ide: 'all' });
  assert.ok(second.changes.every((c) => c.action === 'unchanged'), JSON.stringify(second.changes));
  assert.equal(await readFile(path.join(root, 'CLAUDE.md'), 'utf8'), claude);
});

test('manifesto é determinístico: duas construções são idênticas', async () => {
  const { buildManifest } = await import('../src/core/manifest.js');
  const input = { name: 'x', type: 'custom', profile: 'strict', language: 'js', framework: 'custom', packageManager: 'npm', scm: 'local', ci: 'local' };
  assert.deepEqual(buildManifest(input), buildManifest(input));
});
