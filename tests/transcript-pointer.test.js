import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collectUsage } from '../src/core/usage.js';
import { flowProject, put } from './flow-fixture.js';
import { transcriptLines } from './usage-fixture.js';

// The Stop hook pointer (.nano/state/transcript.json) sits in the agent's
// workspace: the receipt follows it only to the running session's .jsonl
// inside the host transcript root, and records where the usage came from.

const SESSION = '11111111-aaaa';
const host = await mkdtemp(path.join(tmpdir(), 'nano-host-'));
process.env.CLAUDE_CONFIG_DIR = host;
delete process.env.CLAUDE_CODE_SESSION_ID;

async function project() {
  const root = await flowProject({ git: false });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: transcript-jsonl\n');
  return root;
}

async function pointTo(root, file, session = SESSION) {
  await put(root, '.nano/state/transcript.json', JSON.stringify({ path: file, session, at: '2026-11-27T10:00:00.000Z' }));
}

async function hostTranscript(name = `${SESSION}.jsonl`) {
  await put(host, `projects/p/${name}`, transcriptLines());
  return path.join(host, 'projects', 'p', name);
}

test('ponteiro do hook Stop na raiz do host vira usage com proveniência; sem ponteiro, motivo', async () => {
  const root = await project();
  assert.match((await collectUsage(root, {})).usageReason, /hook Stop/);
  await pointTo(root, await hostTranscript());
  const { usage } = await collectUsage(root, {});
  assert.equal(usage.turns, 2);
  assert.deepEqual(usage.provenance, { via: 'stop-hook', sessionId: SESSION, recordedAt: '2026-11-27T10:00:00.000Z' });
  assert.ok(!JSON.stringify(usage).includes(host) && !JSON.stringify(usage).includes('.jsonl'), 'caminho vazou para o usage');
  await put(root, '.nano/state/transcript.json', '{quebrado');
  assert.equal((await collectUsage(root, {})).usage, null);
});

test('ponteiro fora da raiz de transcripts do host é recusado sem ler o arquivo', async () => {
  const root = await project();
  await put(root, `tmp/${SESSION}.jsonl`, transcriptLines());
  await pointTo(root, path.join(root, 'tmp', `${SESSION}.jsonl`));
  const result = await collectUsage(root, {});
  assert.equal(result.usage, null);
  assert.match(result.usageReason, /fora da raiz/);
  await pointTo(root, path.join(host, 'projects', '..', '..', path.basename(root), 'tmp', `${SESSION}.jsonl`));
  assert.match((await collectUsage(root, {})).usageReason, /fora da raiz/, '.. não escapa da raiz');
});

test('ponteiro de outra sessão, sem .jsonl ou com nome de outra sessão é recusado', async () => {
  const root = await project();
  await pointTo(root, await hostTranscript());
  process.env.CLAUDE_CODE_SESSION_ID = '22222222-bbbb';
  try {
    assert.match((await collectUsage(root, {})).usageReason, /outra sessão/);
  } finally {
    delete process.env.CLAUDE_CODE_SESSION_ID;
  }
  await pointTo(root, path.join(host, 'projects', 'p', `${SESSION}.json`));
  assert.match((await collectUsage(root, {})).usageReason, /\.jsonl da sessão/);
  await pointTo(root, await hostTranscript('33333333-cccc.jsonl'));
  assert.match((await collectUsage(root, {})).usageReason, /\.jsonl da sessão/);
});

test('--usage-from explícito vence o ponteiro e registra a proveniência', async () => {
  const root = await project();
  await put(root, 'tmp/s.jsonl', transcriptLines());
  const { usage } = await collectUsage(root, { usageFile: path.join(root, 'tmp/s.jsonl') });
  assert.deepEqual(usage.provenance, { via: 'usage-from' });
});
