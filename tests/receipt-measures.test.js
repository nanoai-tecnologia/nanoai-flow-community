import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { turnsOf, cacheReadRatio, failedAttemptCost, receiptMeasures, escalations } from '../src/core/receipt-measures.js';
import { receiptStats, renderStats } from '../src/core/receipt-stats.js';
import { callTool } from '../src/core/mcp.js';
import { flowProject, put } from './flow-fixture.js';
import { PRICING } from './usage-fixture.js';

// Spec 008, F1-RCP: receipt 1.4 records turns, the cache-read share and the
// cost of the attempts that never reached accept; stats show them.

const ok = { status: 'passed', capabilities: { accept: { status: 'passed' } } };
const no = { status: 'failed', capabilities: { accept: { status: 'failed' } } };
const usage = (input, session, extra = {}) => ({ source: 'transcript-jsonl', session, models: ['model-a'], turns: 10, attempts: 1, tokens: { input, output: 100, cacheRead: input * 3, cacheWrite: 0 }, cost: { currency: 'USD', amount: input / 1000 }, ...extra });
const harness = (hash) => ({ harness: { toolsHash: hash } });

async function receipt(root, id, summary) {
  const dest = path.join(root, '.nano', 'receipts', id);
  await mkdir(dest, { recursive: true });
  await writeFile(path.join(dest, 'summary.json'), JSON.stringify({ schemaVersion: '1.4', receiptId: id, createdAt: '2026-11-28T10:00:00.000Z', tier: 'standard', ...summary }));
}

test('CA-05: turns, cacheReadRatio e failedAttemptCost iguais ao cálculo manual', () => {
  assert.deepEqual(turnsOf({ turns: 12 }, 4), { turns: 12, turnsSource: 'usage' });
  assert.deepEqual(turnsOf(null, 4), { turns: 4, turnsSource: 'next' });
  assert.deepEqual(turnsOf(null, 0), {});
  assert.equal(cacheReadRatio({ input: 250, cacheRead: 750 }), 0.75);
  assert.equal(cacheReadRatio({ input: 250 }), undefined, 'sem cacheRead, campo ausente');
  const receipts = [
    { ...no, issue: 'I-1', receiptId: 'a1', usage: usage(500, 'sA') },
    { ...no, issue: 'I-1', receiptId: 'a2', usage: usage(800, 'sA') },
    { ...ok, issue: 'I-1', receiptId: 'b1', usage: usage(300, 'sB') },
    { ...no, issue: 'I-2', receiptId: 'c1', usage: usage(900, 'sX') }
  ];
  assert.deepEqual(failedAttemptCost(receipts, 'I-1', usage(100, 'sC')), { currency: 'USD', amount: 0.8, sessions: 1 }, 'só a maior leitura da sessão sA; sB aceitou; I-2 é outra issue');
  assert.deepEqual(failedAttemptCost(receipts, 'I-1', usage(100, 'sA')), { currency: 'USD', amount: 0, sessions: 0 }, 'a sessão atual não conta contra si');
  assert.equal(failedAttemptCost(receipts, 'I-1', { tokens: {} }), undefined, 'sem custo no uso atual, campo ausente');
});

test('CA-05 (fluxo): receipt 1.4 com usage do adapter file traz os três campos', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/pricing.yml', PRICING);
  await put(root, '.nano/usage.json', JSON.stringify({ models: ['model-a'], turns: 7, toolCalls: 2, tokens: { input: 100, output: 10, cacheRead: 300, cacheWrite: 0 } }));
  const { summary } = await callTool(root, 'nano_generate_receipt', { skipProjectCommands: true, issue: 'ISSUE-1', detail: 'full' });
  assert.equal(summary.schemaVersion, '1.4');
  assert.deepEqual([summary.turns, summary.turnsSource, summary.cacheReadRatio], [7, 'usage', 0.75]);
  assert.deepEqual(summary.failedAttemptCost, { currency: 'USD', amount: 0, sessions: 0 });
  assert.deepEqual(await receiptMeasures(root, null, { agentSteps: 2 }), { turns: 2, turnsSource: 'next' });
});

test('CA-06: stats mostra failedAttemptCost ao lado do custo de topo; turns e cacheReadRatio por faixa', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-measures-'));
  await receipt(root, 'r1', { ...no, issue: 'I-1', usage: usage(400, 's1') });
  await receipt(root, 'r2', { ...ok, issue: 'I-1', usage: usage(200, 's2') });
  await receipt(root, 'r3', { ...no, issue: 'I-9', usage: usage(600, 's9') });
  const stats = await receiptStats(root);
  assert.deepEqual(stats.failedAttemptCost, { currency: 'USD', amount: 1, sessions: 2 }, 'I-9 nunca aceitou e entra');
  assert.equal(stats.byTier.standard.turns.median, 20, 'a tarefa I-1 soma as duas sessões, a que falhou inclusa');
  assert.equal(stats.byTier.standard.cacheReadRatio.median, 0.75);
  const text = renderStats(stats);
  assert.match(text, /custo das tentativas sem aceite: USD 1\.0000 em 2 sessão/);
  assert.ok(text.indexOf('custo das tentativas') > text.indexOf('custo faturado por tarefa aceita'));
});

// Spec 008, F6: escalations — typed honest exits (abort) and streak escalations
// read from the issue event log, with no aggregate verdict.

test('F6: escalations lista abortos e o gate que chegou a escalate_after', () => {
  const entry = { events: [
    { type: 'start', at: 't0' },
    { type: 'check', failed: ['quality:x'], at: 't1' },
    { type: 'check', infra: ['net'], at: 't2' },         // infra não quebra o streak (RF-A7-1)
    { type: 'check', failed: ['quality:x'], at: 't3' },
    { type: 'check', failed: ['quality:x'], at: 't4' },  // 3ª falha de código seguida
    { type: 'abort', reason: 'só cumpre afrouxando o oráculo', criteria: ['CA-1'], at: 't5' }
  ] };
  assert.deepEqual(escalations(entry, 3), [
    { type: 'abort', reason: 'só cumpre afrouxando o oráculo', criteria: ['CA-1'], at: 't5' },
    { type: 'escalate', gate: 'quality:x', count: 3, at: 't4' }
  ]);
});

test('F6: um check verde zera o streak e sem abort a lista é vazia', () => {
  const entry = { events: [
    { type: 'check', failed: ['g'], at: 'a' },
    { type: 'check', ok: true, at: 'b' },
    { type: 'check', failed: ['g'], at: 'c' }
  ] };
  assert.deepEqual(escalations(entry, 3), []);
  assert.deepEqual(escalations(undefined), []);
});

test('F6 (medida): receiptMeasures emite escalations do entry; ausente sem entry', async () => {
  const root = await flowProject();
  const entry = { events: [{ type: 'abort', reason: 'oráculo frágil', criteria: [], at: 't' }] };
  const measures = await receiptMeasures(root, null, { agentSteps: 1, entry, escalateAfter: 3 });
  assert.deepEqual(measures.escalations, [{ type: 'abort', reason: 'oráculo frágil', criteria: [], at: 't' }]);
  assert.equal((await receiptMeasures(root, null, { agentSteps: 1 })).escalations, undefined);
});

test('F6 (fluxo): o receipt carrega escalations quando a issue registrou um abort', async () => {
  const root = await flowProject();
  await callTool(root, 'nano_accept', { action: 'abort', issue: 'ISSUE-1', reason: 'critério exige afrouxar o oráculo', criteria: 'CA-1' });
  const { summary } = await callTool(root, 'nano_generate_receipt', { skipProjectCommands: true, issue: 'ISSUE-1', detail: 'full' });
  assert.equal(summary.escalations.length, 1);
  assert.deepEqual([summary.escalations[0].type, summary.escalations[0].reason, summary.escalations[0].criteria], ['abort', 'critério exige afrouxar o oráculo', ['CA-1']]);
});

test('CA-07: receipts 1.3 e 1.4 agregam juntos sob a mesma chave harness, nunca entre chaves', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-measures-'));
  await receipt(root, 'r1', { ...ok, schemaVersion: '1.3', issue: 'I-1', usage: usage(200, 's1'), ...harness('sha256:a') });
  await receipt(root, 'r2', { ...ok, issue: 'I-2', usage: usage(400, 's2'), ...harness('sha256:a') });
  const same = await receiptStats(root);
  assert.deepEqual([same.accepted, same.overall.tasks], [2, 2]);
  await receipt(root, 'r3', { ...ok, issue: 'I-3', usage: usage(400, 's3'), ...harness('sha256:b') });
  const mixed = await receiptStats(root);
  assert.equal(mixed.overall, undefined);
  assert.equal(mixed.groups.length, 2);
});
