import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { callTool } from '../src/core/mcp.js';
import { collectUsage, readTranscript } from '../src/core/usage.js';
import { flowProject, put } from './flow-fixture.js';

const SENTINEL = 'SEGREDO-SENTINELA-NAO-PODE-VAZAR';
const USAGE = { models: ['model-a'], turns: 14, toolCalls: 31, tokens: { input: 41000, output: 6200, cacheRead: 390000, cacheWrite: 22000 } };
const PRICING = 'currency: USD\nmodels:\n  model-a:\n    input: 3.00\n    output: 15.00\n    cacheRead: 0.30\n    cacheWrite: 3.75\n';

function transcriptLines() {
  const assistant = (id, model, usage, content) => ({ type: 'assistant', message: { id, role: 'assistant', model, usage, content } });
  return [
    { type: 'user', message: { role: 'user', content: `pedido com ${SENTINEL}` } },
    assistant('m1', 'model-a', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 }, [{ type: 'text', text: SENTINEL }]),
    assistant('m1', 'model-a', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 }, [{ type: 'tool_use', name: 'x', input: { path: SENTINEL } }]),
    assistant('m2', 'model-b', { input_tokens: 200, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, [{ type: 'tool_use' }, { type: 'tool_use' }]),
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: SENTINEL }] } }
  ].map((line) => JSON.stringify(line)).join('\n') + '\nlinha-que-nao-e-json\n';
}

async function receiptSummary(root, args = {}) {
  const result = await callTool(root, 'nano_generate_receipt', { skipProjectCommands: true, issue: 'ISSUE-1', ...args });
  return { result, raw: await readFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), 'utf8') };
}

test('CA-07: adapter file → usage do receipt igual ao .nano/usage.json normalizado', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/usage.json', JSON.stringify(USAGE));
  const { result } = await receiptSummary(root);
  const usage = result.summary.usage;
  assert.equal(result.summary.schemaVersion, '1.1');
  assert.deepEqual({ models: usage.models, turns: usage.turns, toolCalls: usage.toolCalls, tokens: usage.tokens }, USAGE);
  assert.equal(usage.source, 'file');
  assert.equal(result.summary.issue, 'ISSUE-1');
  assert.equal(result.summary.tier, 'standard');
});

test('CA-08: adapter transcript-jsonl soma tokens, turnos e tool calls sem vazar conteúdo', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: transcript-jsonl\n');
  await put(root, 'tmp/session.jsonl', transcriptLines());
  const { result, raw } = await receiptSummary(root, { usageFrom: 'tmp/session.jsonl' });
  const usage = result.summary.usage;
  assert.deepEqual(usage.tokens, { input: 300, output: 30, cacheRead: 1000, cacheWrite: 50 });
  assert.equal(usage.turns, 2, 'mensagem repetida (mesmo id) conta um turno');
  assert.equal(usage.toolCalls, 3);
  assert.deepEqual(usage.models.sort(), ['model-a', 'model-b']);
  assert.ok(!raw.includes(SENTINEL), 'conteúdo do transcript vazou para o receipt');
  assert.ok(!raw.includes('session.jsonl'), 'caminho do transcript vazou para o receipt');
});

test('transcript-jsonl lê chaves configuráveis (neutralidade)', async () => {
  const root = await flowProject();
  const line = JSON.stringify({ who: 'bot', llm: 'm', counts: { in: 5, out: 7 } });
  await put(root, 't.jsonl', `${line}\n${line}\n`);
  const usage = await readTranscript(path.join(root, 't.jsonl'), { role_key: 'who', role_value: 'bot', model_key: 'llm', usage_key: 'counts', id_key: 'none', content_key: 'none', tool_type: 'x', fields: { input: 'in', output: 'out', cacheRead: 'cr', cacheWrite: 'cw' } });
  assert.deepEqual(usage.tokens, { input: 10, output: 14, cacheRead: 0, cacheWrite: 0 });
  assert.equal(usage.turns, 2);
});

test('CA-09: sem adapter → usage null + usageReason, receipt continua passed', async () => {
  const root = await flowProject();
  const { result } = await receiptSummary(root);
  assert.equal(result.summary.usage, null);
  assert.match(result.summary.usageReason, /usage\.adapter/);
  assert.equal(result.summary.status, 'passed');
});

test('CA-10: com pricing.yml o custo bate com o cálculo manual; modelo sem preço → cost null + aviso', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/usage.json', JSON.stringify(USAGE));
  await put(root, '.nano/pricing.yml', PRICING);
  const expected = (41000 * 3 + 6200 * 15 + 390000 * 0.3 + 22000 * 3.75) / 1e6;
  const priced = (await collectUsage(root, {})).usage.cost;
  assert.equal(priced.currency, 'USD');
  assert.ok(Math.abs(priced.amount - expected) < 1e-6, `${priced.amount} vs ${expected}`);
  await put(root, '.nano/usage.json', JSON.stringify({ ...USAGE, models: ['model-z'] }));
  const unpriced = await collectUsage(root, {});
  assert.equal(unpriced.usage.cost, null);
  assert.match(unpriced.usageWarnings.join(), /model-z/);
});

test('pricing.yml inválido: aviso com o caminho da chave e receipt sem custo', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/usage.json', JSON.stringify(USAGE));
  await put(root, '.nano/pricing.yml', 'currency: USD\nmodels:\n  model-a:\n    input: caro\n');
  const { usage, usageWarnings } = await collectUsage(root, {});
  assert.equal(usage.cost, null);
  assert.match(usageWarnings.join(), /models\.model-a\.input/);
});

test('RNF-06: transcript de 10 MB lido em streaming em < 500 ms', async () => {
  const root = await flowProject({ git: false });
  const line = JSON.stringify({ message: { id: 'x', role: 'assistant', model: 'm', usage: { input_tokens: 1, output_tokens: 1 }, content: 'y'.repeat(900) } });
  const lines = [];
  for (let i = 0; i < 10_500; i += 1) lines.push(line.replace('"x"', `"x${i}"`));
  await mkdir(path.join(root, 'big'), { recursive: true });
  await writeFile(path.join(root, 'big/t.jsonl'), lines.join('\n'));
  const started = performance.now();
  const usage = await readTranscript(path.join(root, 'big/t.jsonl'));
  const elapsed = performance.now() - started;
  assert.equal(usage.turns, 10_500);
  assert.ok(elapsed < 500, `${elapsed.toFixed(0)} ms`);
});
