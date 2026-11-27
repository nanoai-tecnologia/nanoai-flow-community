import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { collectUsage, readTranscript } from '../src/core/usage.js';
import { flowProject, put } from './flow-fixture.js';
import { SENTINEL, USAGE, PRICING, transcriptLines } from './usage-fixture.js';

// Core side of CA-07..CA-09; the same checks through nano_generate_receipt live
// in parity-flow.test.js.

test('CA-07 (core): adapter file → usage igual ao .nano/usage.json normalizado, com issue e faixa', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/usage.json', JSON.stringify(USAGE));
  const { usage } = await collectUsage(root, { issue: 'ISSUE-1', tier: 'standard' });
  assert.deepEqual({ models: usage.models, turns: usage.turns, toolCalls: usage.toolCalls, tokens: usage.tokens }, USAGE);
  assert.equal(usage.source, 'file');
  assert.equal(usage.issue, 'ISSUE-1');
  assert.equal(usage.tier, 'standard');
});

test('CA-08 (core): adapter transcript-jsonl soma tokens, turnos e tool calls sem levar conteúdo nem caminho', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: transcript-jsonl\n');
  await put(root, 'tmp/session.jsonl', transcriptLines());
  const result = await collectUsage(root, { usageFile: path.join(root, 'tmp/session.jsonl') });
  assert.deepEqual(result.usage.tokens, { input: 300, output: 30, cacheRead: 1000, cacheWrite: 50 });
  assert.equal(result.usage.turns, 2, 'mensagem repetida (mesmo id) conta um turno');
  assert.equal(result.usage.toolCalls, 3);
  assert.deepEqual(result.usage.models.sort(), ['model-a', 'model-b']);
  assert.ok(!JSON.stringify(result).includes(SENTINEL), 'conteúdo do transcript vazou para o usage');
  assert.ok(!JSON.stringify(result).includes('session.jsonl'), 'caminho do transcript vazou para o usage');
});

test('transcript-jsonl sem --usage-from usa o transcript gravado pelo hook Stop; ponteiro ausente degrada com motivo', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: transcript-jsonl\n');
  const missing = await collectUsage(root, {});
  assert.equal(missing.usage, null);
  assert.match(missing.usageReason, /hook Stop/);
  await put(root, 'tmp/session.jsonl', transcriptLines());
  await put(root, '.nano/state/transcript.json', JSON.stringify({ path: path.join(root, 'tmp/session.jsonl') }));
  const { usage } = await collectUsage(root, {});
  assert.equal(usage.source, 'transcript-jsonl');
  assert.equal(usage.turns, 2);
  assert.ok(!JSON.stringify(usage).includes('session.jsonl'), 'caminho do transcript vazou para o usage');
  await put(root, '.nano/state/transcript.json', '{quebrado');
  assert.equal((await collectUsage(root, {})).usage, null);
});

test('CA-09 (core): sem adapter → usage null com usageReason', async () => {
  const root = await flowProject({ git: false });
  const result = await collectUsage(root, {});
  assert.equal(result.usage, null);
  assert.match(result.usageReason, /usage\.adapter/);
});

test('transcript-jsonl lê chaves configuráveis (neutralidade)', async () => {
  const root = await flowProject();
  const line = JSON.stringify({ who: 'bot', llm: 'm', counts: { in: 5, out: 7 } });
  await put(root, 't.jsonl', `${line}\n${line}\n`);
  const usage = await readTranscript(path.join(root, 't.jsonl'), { role_key: 'who', role_value: 'bot', model_key: 'llm', usage_key: 'counts', id_key: 'none', content_key: 'none', tool_type: 'x', fields: { input: 'in', output: 'out', cacheRead: 'cr', cacheWrite: 'cw' } });
  assert.deepEqual(usage.tokens, { input: 10, output: 14, cacheRead: 0, cacheWrite: 0 });
  assert.equal(usage.turns, 2);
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
