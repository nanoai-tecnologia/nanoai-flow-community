import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { collectUsage, coldCacheGaps, usageConfig } from '../src/core/usage.js';
import { flowProject, put } from './flow-fixture.js';
import { transcriptLines } from './usage-fixture.js';

// Spec 007, RF-A2-4: coldCacheGaps only when the adapter gives a time per turn.

const assistant = (id, timestamp) => JSON.stringify({ type: 'assistant', timestamp, message: { id, role: 'assistant', model: 'model-a', usage: { input_tokens: 1, output_tokens: 1 }, content: [] } });

test('RF-A2-4: transcript com horário por turno marca pausas acima do TTL padrão (300 s)', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: transcript-jsonl\n');
  const lines = [
    assistant('m1', '2026-11-24T10:00:00.000Z'),
    assistant('m1', '2026-11-24T10:00:01.000Z'),
    assistant('m2', '2026-11-24T10:02:00.000Z'),
    assistant('m3', '2026-11-24T10:11:00.000Z'),
    assistant('m4', '2026-11-24T10:12:00.000Z')
  ];
  await put(root, 'tmp/s.jsonl', `${lines.join('\n')}\n`);
  const { usage } = await collectUsage(root, { usageFile: path.join(root, 'tmp/s.jsonl') });
  assert.equal(usage.turns, 4);
  assert.deepEqual(usage.coldCacheGaps, [{ afterTurn: 2, pauseS: 540 }]);
});

test('RF-A2-4: usage.cache_ttl_seconds do project.yml muda o limiar', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: transcript-jsonl\n  cache_ttl_seconds: 60\n');
  assert.equal((await usageConfig(root)).cacheTtlSeconds, 60);
  await put(root, 'tmp/s.jsonl', `${[assistant('m1', '2026-11-24T10:00:00Z'), assistant('m2', '2026-11-24T10:02:00Z')].join('\n')}\n`);
  const { usage } = await collectUsage(root, { usageFile: path.join(root, 'tmp/s.jsonl') });
  assert.deepEqual(usage.coldCacheGaps, [{ afterTurn: 1, pauseS: 120 }]);
});

test('RF-A2-4: sem horário por turno o campo fica ausente (transcript e adapter file)', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: transcript-jsonl\n');
  await put(root, 'tmp/s.jsonl', transcriptLines());
  const { usage } = await collectUsage(root, { usageFile: path.join(root, 'tmp/s.jsonl') });
  assert.equal('coldCacheGaps' in usage, false);
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/usage.json', JSON.stringify({ models: ['m'], turns: 2, tokens: { input: 1 } }));
  assert.equal('coldCacheGaps' in (await collectUsage(root, {})).usage, false);
});

test('RF-A2-4: adapter file com turnTimes; horário presente sem pausa longa dá lista vazia', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/usage.json', JSON.stringify({ models: ['m'], turns: 3, tokens: { input: 1 }, turnTimes: ['2026-11-24T10:00:00Z', '2026-11-24T10:20:00Z', 'invalido', '2026-11-24T10:21:00Z'] }));
  assert.deepEqual((await collectUsage(root, {})).usage.coldCacheGaps, [{ afterTurn: 1, pauseS: 1200 }]);
  assert.deepEqual(coldCacheGaps([[1, 0], [2, 1000]]), { coldCacheGaps: [] });
  assert.deepEqual(coldCacheGaps([]), {});
});
