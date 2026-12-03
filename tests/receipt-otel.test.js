import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { receiptOtel } from '../src/core/receipt-otel.js';

// Spec 008 (09-3): receipts exportam como spans GenAI do OpenTelemetry (OTLP/JSON),
// sem chamar modelo nem enviar nada; o host despacha o OTLP.

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-otel-'));
async function receipt(root, id, summary) {
  const dest = path.join(root, '.nano', 'receipts', id);
  await mkdir(dest, { recursive: true });
  await writeFile(path.join(dest, 'summary.json'), JSON.stringify({ schemaVersion: '1.4', receiptId: id, createdAt: '2026-12-02T10:00:00.000Z', ...summary }));
}
const attr = (span, key) => span.attributes.find((item) => item.key === key)?.value;

test('sem receipts: skipped e nenhum span', async () => {
  const out = await receiptOtel(await dir());
  assert.deepEqual([out.status, out.count], ['skipped', 0]);
});

test('mapeia usage, status e harness para atributos GenAI; falha vira span ERROR', async () => {
  const root = await dir();
  await receipt(root, 'r1', { status: 'passed', issue: 'I-1', stateId: 'sha256:s', harness: { toolsHash: 'sha256:t' }, turns: 9, usage: { models: ['claude-opus-5-5'], tokens: { input: 100, output: 50, cacheRead: 900 }, cost: { currency: 'USD', amount: 1.25 } } });
  await receipt(root, 'r2', { status: 'failed', issue: 'I-2' });
  const out = await receiptOtel(root);
  assert.equal(out.status, 'built');
  const spans = out.resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, 2);
  const s1 = spans[0];
  assert.equal(s1.name, 'invoke_workflow I-1');
  assert.deepEqual(attr(s1, 'gen_ai.operation.name'), { stringValue: 'invoke_agent' });
  assert.deepEqual(attr(s1, 'gen_ai.request.model'), { stringValue: 'claude-opus-5-5' });
  assert.deepEqual(attr(s1, 'gen_ai.usage.input_tokens'), { intValue: '100' });
  assert.deepEqual(attr(s1, 'gen_ai.usage.cache_read_input_tokens'), { intValue: '900' });
  assert.deepEqual(attr(s1, 'nano.cost_usd'), { doubleValue: 1.25 });
  assert.deepEqual(attr(s1, 'nano.turns'), { intValue: '9' });
  assert.equal(s1.status.code, 1);
  assert.equal(spans[1].status.code, 2, 'receipt vermelho = span ERROR');
  assert.equal(attr(spans[1], 'gen_ai.usage.input_tokens'), undefined, 'sem usage, atributo ausente');
  assert.match(out.resourceSpans[0].resource.attributes.find((a) => a.key === 'service.name').value.stringValue, /nano-flow/);
});
