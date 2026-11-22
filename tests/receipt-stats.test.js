import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { receiptStats, percentile, renderStats } from '../src/core/receipt-stats.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-stats-'));

async function receipt(root, id, summary) {
  const dest = path.join(root, '.nano', 'receipts', id);
  await mkdir(dest, { recursive: true });
  await writeFile(path.join(dest, 'summary.json'), JSON.stringify({ schemaVersion: '1.1', receiptId: id, createdAt: '2026-11-21T10:00:00.000Z', ...summary }));
}

const ok = { status: 'passed', capabilities: { accept: { status: 'passed' } } };
const usage = (input, extra = {}) => ({ source: 'file', models: ['model-a'], turns: 10, toolCalls: 3, attempts: 1, tokens: { input, output: 100, cacheRead: input, cacheWrite: 0 }, cost: { currency: 'USD', amount: input / 1000 }, ...extra });

test('CA-11: agrega por issue aceita, faixa e modelo; issue sem accept fica fora; 1.0 conta como sem uso', async () => {
  const root = await dir();
  await receipt(root, 'r1', { ...ok, issue: 'I-1', tier: 'trivial', usage: usage(1000) });
  await receipt(root, 'r2', { ...ok, issue: 'I-2', tier: 'standard', usage: usage(3000, { models: ['model-b'] }) });
  await receipt(root, 'r3', { status: 'failed', capabilities: { accept: { status: 'failed' } }, issue: 'I-3', tier: 'standard', usage: usage(9000) });
  await receipt(root, 'r4', { schemaVersion: '1.0', status: 'passed' });
  const stats = await receiptStats(root);
  assert.equal(stats.accepted, 2);
  assert.equal(stats.withoutUsage, 1);
  assert.deepEqual(Object.keys(stats.byTier).sort(), ['standard', 'trivial']);
  assert.deepEqual(Object.keys(stats.byModel).sort(), ['model-a', 'model-b']);
  assert.equal(stats.byTier.trivial.tokens.median, 2100);
});

// cacheHitRate = cacheRead / (input + cacheRead) per accepted task (cacheWrite
// does not count), reported as nearest-rank median and p90 per group.
const cached = (input, cacheRead, extra = {}) => usage(input, { tokens: { input, output: 50, cacheRead, cacheWrite: 999 }, ...extra });

test('CA-11: taxa de cache por tarefa vem de cacheRead vs input, com mediana e p90 por faixa e modelo', async () => {
  const root = await dir();
  await receipt(root, 'c1', { ...ok, issue: 'I-1', tier: 'trivial', usage: cached(1000, 3000) });
  await receipt(root, 'c2', { ...ok, issue: 'I-2', tier: 'trivial', usage: cached(1000, 1000) });
  await receipt(root, 'c3', { ...ok, issue: 'I-3', tier: 'standard', usage: cached(900, 100, { models: ['model-b'] }) });
  await receipt(root, 'c4', { ...ok, issue: 'I-4', tier: 'standard', usage: cached(500, 0, { models: ['model-b'] }) });
  await receipt(root, 'c5', { ...ok, issue: 'I-5', tier: 'standard', usage: cached(0, 0, { models: ['model-b'] }) });
  const stats = await receiptStats(root);
  assert.deepEqual(stats.overall.cacheHitRate, { median: 0.1, p90: 0.75 }, 'tarefa sem input nem cacheRead fica fora');
  assert.deepEqual(stats.byTier.trivial.cacheHitRate, { median: 0.5, p90: 0.75 });
  assert.deepEqual(stats.byTier.standard.cacheHitRate, { median: 0, p90: 0.1 });
  assert.deepEqual(stats.byModel['model-a'].cacheHitRate, { median: 0.5, p90: 0.75 });
  assert.match(renderStats(stats), /todas .* 0\.10 \/ 0\.75/);
});

test('CA-29: soma todas as tentativas da issue e reporta mediana e p90 por modelo, sem média', async () => {
  const root = await dir();
  await receipt(root, 'a1', { status: 'failed', capabilities: { accept: { status: 'failed' } }, issue: 'I-1', usage: usage(1000, { attempts: 1 }) });
  await receipt(root, 'a2', { ...ok, issue: 'I-1', usage: usage(2000, { attempts: 3 }) });
  const stats = await receiptStats(root);
  assert.equal(stats.overall.tasks, 1);
  assert.equal(stats.overall.cost.median, 3, 'custo soma a tentativa que falhou (1) e a aceita (2)');
  assert.equal(stats.overall.attempts.median, 3);
  assert.ok(stats.byModel['model-a'].tokens.p90 > 0);
  assert.ok(!/"(mean|average|avg|media)"/i.test(JSON.stringify(stats)), 'payload não pode ter média');
});

test('transcript cumulativo: mesma sessão conta a maior leitura, não a soma', async () => {
  const root = await dir();
  await receipt(root, 'b1', { ...ok, issue: 'I-1', usage: usage(1000, { session: 's1', source: 'transcript-jsonl' }) });
  await receipt(root, 'b2', { ...ok, issue: 'I-1', usage: usage(5000, { session: 's1', source: 'transcript-jsonl' }) });
  const stats = await receiptStats(root);
  assert.equal(stats.overall.tokens.median, 10100);
});

test('stats sem receipts com usage → skipped com motivo, exit 0', async () => {
  const root = await dir();
  await receipt(root, 'r1', { ...ok, issue: 'I-1', usage: null, usageReason: 'x' });
  const stats = await receiptStats(root);
  assert.equal(stats.status, 'skipped');
  assert.match(stats.reason, /usage\.adapter/);
});

test('percentil por posição (nearest-rank)', () => {
  assert.equal(percentile([5, 1, 3], 50), 3);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.equal(percentile([], 50), null);
});

test('CA-13: stats sobre 1.000 receipts sintéticos em < 2 s', async () => {
  const root = await dir();
  for (let i = 0; i < 1000; i += 1) await receipt(root, `r${String(i).padStart(4, '0')}`, { ...ok, issue: `I-${i % 300}`, tier: i % 2 ? 'trivial' : 'standard', usage: usage(1000 + i) });
  const started = performance.now();
  const stats = await receiptStats(root);
  const elapsed = performance.now() - started;
  assert.equal(stats.accepted, 300);
  assert.ok(elapsed < 2000, `${elapsed.toFixed(0)} ms`);
});

test('stats (core) só lê: não gera receipt nem altera os existentes (MCP em parity-flow.test.js)', async () => {
  const root = await dir();
  await receipt(root, 'r1', { ...ok, issue: 'I-1', usage: usage(1000) });
  const before = await readFile(path.join(root, '.nano', 'receipts', 'r1', 'summary.json'), 'utf8');
  const stats = await receiptStats(root);
  assert.equal(stats.accepted, 1);
  assert.deepEqual(await readdir(path.join(root, '.nano', 'receipts')), ['r1']);
  assert.equal(await readFile(path.join(root, '.nano', 'receipts', 'r1', 'summary.json'), 'utf8'), before);
});
