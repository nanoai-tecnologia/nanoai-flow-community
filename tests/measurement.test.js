import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bench } from '../src/core/bench.js';
import { logOverride, overrideStats } from '../src/core/overrides.js';
import { generateReceipt } from '../src/core/receipt.js';
import { latestReceipt } from '../src/core/receipt-store.js';
import { emit } from '../src/core/emitters.js';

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

test('override com issue e achado grava o escopo no history (MCP em mcp.test.js)', async () => {
  const root = await dir();
  const stats = await logOverride(root, 'rebaixar faixa', { issue: 'ISSUE-1', finding: 'tier:trivial' });
  assert.equal(stats.overrides, 1);
  const entry = JSON.parse((await readFile(path.join(root, '.nano', 'history.jsonl'), 'utf8')).trim());
  assert.equal(entry.note, 'rebaixar faixa');
  assert.equal(entry.issue, 'ISSUE-1');
  assert.equal(entry.finding, 'tier:trivial');
});

test('receipt persiste força do oráculo como sinal de fitness agregável', async () => {
  const root = await dir();
  const check = { status: 'passed', projectCommandsRun: true, checks: [], capabilities: { oracle: { score: 40, missing: ['e2e smoke'] } } };
  await generateReceipt(root, { check });
  const summary = await latestReceipt(root);
  assert.equal(summary.capabilities.oracle.score, 40);
});

test('overrideStats sem receipts não divide por zero', async () => {
  const root = await dir();
  const stats = await overrideStats(root);
  assert.equal(stats.overrides, 0);
  assert.equal(stats.receipts, 0);
  assert.equal(stats.rate, null);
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
