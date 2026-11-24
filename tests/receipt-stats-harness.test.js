import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { receiptStats, renderStats } from '../src/core/receipt-stats.js';
import { dispersion, taskBill, SMALL_SAMPLE_WARNING } from '../src/core/receipt-groups.js';
import { PRICING } from './usage-fixture.js';

// Spec 007, A2 and A7: billed cost per accepted task, groups per harness
// manifest, dispersion, small-sample warning and autonomy per tier.

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-stats-007-'));
const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;
const ok = { status: 'passed', capabilities: { accept: { status: 'passed' } } };
const failed = { status: 'failed', capabilities: { accept: { status: 'failed' } } };

async function receipt(root, id, summary) {
  const dest = path.join(root, '.nano', 'receipts', id);
  await mkdir(dest, { recursive: true });
  await writeFile(path.join(dest, 'summary.json'), JSON.stringify({ schemaVersion: '1.2', receiptId: id, createdAt: '2026-11-24T10:00:00.000Z', ...summary }));
}

async function pricing(root) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'pricing.yml'), PRICING);
}

const usage = (tokens, extra = {}) => ({ source: 'file', models: ['model-a'], turns: 5, toolCalls: 2, attempts: 1, tokens, cost: null, ...extra });
const harness = (toolsHash, tier = 'standard') => ({ engine: '1.6.2', edition: 'community', tier, toolsHash, rulesHash: HASH_A, gates: [] });

// Prices of model-a in usage-fixture.js, per 1M tokens.
const manual = ({ input, output, cacheRead, cacheWrite }) => (input * 3 + output * 15 + cacheRead * 0.3 + cacheWrite * 3.75) / 1_000_000;

test('CA-07: billedCostPerAccepted com cache read/write conhecidos bate com o cálculo manual por tipo de token', async () => {
  const root = await dir();
  await pricing(root);
  const a = { input: 1000, output: 200, cacheRead: 50000, cacheWrite: 4000 };
  const b = { input: 2000, output: 500, cacheRead: 100000, cacheWrite: 0 };
  const c1 = { input: 1000, output: 100, cacheRead: 0, cacheWrite: 10000 };
  const c2 = { input: 500, output: 100, cacheRead: 20000, cacheWrite: 0 };
  await receipt(root, 'r1', { ...ok, issue: 'I-A', tier: 'standard', harness: harness(HASH_A), usage: usage(a) });
  await receipt(root, 'r2', { ...ok, issue: 'I-B', tier: 'standard', harness: harness(HASH_A), usage: usage(b) });
  await receipt(root, 'r3', { ...failed, issue: 'I-C', tier: 'standard', harness: harness(HASH_A), usage: usage(c1) });
  await receipt(root, 'r4', { ...ok, issue: 'I-C', tier: 'standard', harness: harness(HASH_A), usage: usage(c2) });
  const stats = await receiptStats(root);
  const costs = [manual(a), manual(b), manual(c1) + manual(c2)].sort((x, y) => x - y);
  const cost = stats.billedCostPerAccepted;
  assert.equal(cost.currency, 'USD');
  assert.ok(Math.abs(cost.median - costs[1]) < 1e-9, `mediana ${cost.median} vs ${costs[1]}`);
  assert.ok(Math.abs(cost.p90 - costs[2]) < 1e-9, `p90 ${cost.p90} vs ${costs[2]}`);
  assert.ok(Math.abs(cost.p25 - costs[0]) < 1e-9 && Math.abs(cost.p75 - costs[2]) < 1e-9);
  assert.ok(cost.cv > 0, 'dispersão presente');
  assert.deepEqual(stats.groups[0].tokens, { input: 4500, output: 900, cacheRead: 170000, cacheWrite: 14000 });
  assert.match(renderStats(stats).split('\n')[0], /^custo faturado por tarefa aceita: USD 0\.0435 · 0\.0510/);
});

test('CA-07: sem .nano/pricing.yml nem custo registrado → null com motivo e tokens por tipo', async () => {
  const root = await dir();
  await receipt(root, 'r1', { ...ok, issue: 'I-A', harness: harness(HASH_A), usage: usage({ input: 10, output: 1, cacheRead: 5, cacheWrite: 2 }) });
  const stats = await receiptStats(root);
  assert.equal(stats.billedCostPerAccepted, null);
  assert.match(stats.billedCostReason, /pricing\.yml/);
  assert.equal(stats.groups[0].billedCostPerAccepted, null);
  assert.match(stats.groups[0].reason, /pricing\.yml/);
  assert.deepEqual(stats.tokens, { input: 10, output: 1, cacheRead: 5, cacheWrite: 2 });
  assert.match(renderStats(stats), /custo faturado por tarefa aceita: — \(sem \.nano\/pricing\.yml/);
});

test('CA-07: parte com vários modelos usa o custo registrado no receipt; modelo sem preço deixa a tarefa sem custo', () => {
  const pricingTable = { currency: 'USD', models: { 'model-a': { input: 1 } } };
  assert.deepEqual(taskBill([{ models: ['m1', 'm2'], tokens: {}, cost: { currency: 'USD', amount: 0.5 } }], pricingTable), { currency: 'USD', amount: 0.5 });
  assert.equal(taskBill([{ models: ['sem-preco'], tokens: { input: 1 }, cost: null }], pricingTable), null);
  assert.equal(taskBill([{ models: ['m1'], cost: { currency: 'USD', amount: 1 } }, { models: ['m2'], cost: { currency: 'BRL', amount: 1 } }], null), null, 'moedas diferentes não somam');
});

test('CA-08: receipts com toolsHash diferentes nunca caem no mesmo grupo (nem a mesma issue)', async () => {
  const root = await dir();
  await pricing(root);
  const tokens = { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0 };
  await receipt(root, 'r1', { ...ok, issue: 'I-1', tier: 'standard', harness: harness(HASH_A), usage: usage(tokens) });
  await receipt(root, 'r2', { ...ok, issue: 'I-2', tier: 'standard', harness: harness(HASH_A), usage: usage(tokens) });
  await receipt(root, 'r3', { ...ok, issue: 'I-1', tier: 'standard', harness: harness(HASH_B), usage: usage(tokens) });
  const stats = await receiptStats(root);
  assert.deepEqual(stats.groups.map((group) => [group.key.toolsHash, group.tasks]), [[HASH_A, 2], [HASH_B, 1]]);
  assert.equal(stats.overall, undefined, 'visão geral misturaria manifestos');
  assert.equal(stats.byTier, undefined);
  assert.equal(stats.billedCostPerAccepted, null);
  assert.match(stats.billedCostReason, /manifestos/);
  const lines = renderStats(stats).split('\n');
  assert.match(lines[0], /^custo faturado por tarefa aceita \[faixa standard · tools aaaaaaaaaaaa\]/);
  assert.ok(lines.some((line) => /\[faixa standard · tools bbbbbbbbbbbb\]/.test(line)));
});

test('CA-08: receipt sem harness (1.1) forma grupo próprio, sem manifesto', async () => {
  const root = await dir();
  const tokens = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  await receipt(root, 'r1', { ...ok, schemaVersion: '1.1', issue: 'I-1', usage: usage(tokens) });
  await receipt(root, 'r2', { ...ok, issue: 'I-2', harness: harness(HASH_A), usage: usage(tokens) });
  const stats = await receiptStats(root);
  assert.deepEqual(stats.groups.map((group) => group.key.toolsHash).sort(), [HASH_A, null].sort());
  assert.match(renderStats(stats), /tools sem manifesto/);
});

test('CA-09: grupo com menos de 5 tarefas traz o aviso de amostra pequena; com 5 não', async () => {
  const root = await dir();
  const tokens = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  for (let i = 0; i < 5; i += 1) await receipt(root, `s${i}`, { ...ok, issue: `S-${i}`, tier: 'standard', harness: harness(HASH_A), usage: usage(tokens) });
  for (let i = 0; i < 3; i += 1) await receipt(root, `t${i}`, { ...ok, issue: `T-${i}`, tier: 'trivial', harness: harness(HASH_A, 'trivial'), usage: usage(tokens) });
  const stats = await receiptStats(root);
  const byTier = Object.fromEntries(stats.groups.map((group) => [group.key.tier, group]));
  assert.deepEqual(byTier.trivial.warnings, [SMALL_SAMPLE_WARNING]);
  assert.equal(SMALL_SAMPLE_WARNING, 'amostra pequena (< 5 tarefas)');
  assert.deepEqual(byTier.standard.warnings, []);
  assert.deepEqual(stats.warnings, [], '8 tarefas no total');
  assert.match(renderStats(stats), /⚠ amostra pequena \(< 5 tarefas\)/);
});

test('RF-A2-3: dispersão com p25, p75 e coeficiente de variação (sem média no payload)', () => {
  assert.deepEqual(dispersion([1, 2, 3, 4]), { median: 2, p90: 4, p25: 1, p75: 3, cv: 0.4472 });
  assert.deepEqual(dispersion([0, 0]), { median: 0, p90: 0, p25: 0, p75: 0, cv: 0 });
  assert.equal(dispersion([]), null);
});

const autonomy = (humanSteps, unattendedMaxS) => ({ humanSteps, unattendedMaxS, gateFailures: {}, checks: 2 });

test('CA-22: receipt stats mostra autonomy por faixa (mediana e p90)', async () => {
  const root = await dir();
  const tokens = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  const standard = [[0, 600], [1, 1200], [3, 3600]];
  for (const [i, [steps, alone]] of standard.entries()) await receipt(root, `s${i}`, { ...ok, issue: `S-${i}`, tier: 'standard', harness: harness(HASH_A), usage: usage(tokens), autonomy: autonomy(steps, alone) });
  await receipt(root, 't0', { ...ok, issue: 'T-0', tier: 'trivial', harness: harness(HASH_A, 'trivial'), usage: usage(tokens), autonomy: autonomy(2, 90) });
  await receipt(root, 't1', { ...ok, issue: 'T-1', tier: 'trivial', harness: harness(HASH_A, 'trivial'), usage: usage(tokens) });
  const stats = await receiptStats(root);
  const byTier = Object.fromEntries(stats.groups.map((group) => [group.key.tier, group.autonomy]));
  assert.deepEqual(byTier.standard.humanSteps, { median: 1, p90: 3 });
  assert.deepEqual(byTier.standard.unattendedMaxS, { median: 1200, p90: 3600 });
  assert.deepEqual(byTier.trivial.humanSteps, { median: 2, p90: 2 });
  assert.equal(byTier.trivial.tasks, 1, 'tarefa sem autonomy fica fora da agregação');
  assert.deepEqual(stats.byTier.standard.autonomy.humanSteps, { median: 1, p90: 3 });
  const text = renderStats(stats);
  assert.match(text, /autonomia \(mediana · p90\): idas ao humano 1 · 3 · sem intervenção 1200 s · 3600 s/);
  const lines = text.split('\n');
  assert.ok(lines.findIndex((line) => line.startsWith('autonomia')) < lines.findIndex((line) => line.startsWith('tokens por tipo')), 'autonomia antes dos tokens');
});

test('CA-22: sem receipts com autonomy a linha diz como obter', async () => {
  const root = await dir();
  await receipt(root, 'r1', { ...ok, issue: 'I-1', harness: harness(HASH_A), usage: usage({ input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }) });
  const stats = await receiptStats(root);
  assert.equal(stats.groups[0].autonomy, null);
  assert.match(renderStats(stats), /autonomia: — .*--issue/);
});
