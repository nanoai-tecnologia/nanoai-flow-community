import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { generateReceipt } from '../src/core/receipt.js';
import { readReceipts } from '../src/core/receipt-store.js';
import { activeGates, expandLine } from '../src/core/receipt-format.js';
import { dispatch, callTool } from '../src/core/mcp.js';
import { DEFAULT_RULES } from '../src/core/emitters.js';
import { flowProject, put } from './flow-fixture.js';

// Spec 007, RF-A2-2: every receipt carries the harness manifest.

const sha = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const check = {
  status: 'failed', projectCommandsRun: true,
  checks: [
    { name: 'static:file-lines', status: 'failed' }, { name: 'file:src/a.js', status: 'failed', message: '300 linhas' },
    { name: 'oracle:tamper', status: 'passed' },
    { name: 'commands:check', status: 'failed', message: '[infra] timeout sem saída', failureClass: 'infra', command: 'check', result: { ok: false, code: null, signal: null, timedOut: true, stdout: '', stderr: '' } }
  ]
};

test('RF-A2-2: receipt traz harness com engine, edição, faixa, hash do tools/list servido, hash das regras e gates', async () => {
  const root = await flowProject();
  const { summary } = await generateReceipt(root, { check, tier: 'trivial', usageInfo: { usage: null, usageReason: 'x', usageWarnings: [] } });
  const tools = (await dispatch(root, { method: 'tools/list' })).tools;
  assert.deepEqual(summary.harness, {
    engine: pkg.version, edition: 'community', tier: 'trivial',
    toolsHash: sha(JSON.stringify(tools)), rulesHash: sha(DEFAULT_RULES.replace(/\r\n/g, '\n')),
    gates: ['commands:check', 'oracle:tamper', 'static:file-lines']
  });
  assert.deepEqual(summary.commands, [{ name: 'check', ok: false, failureClass: 'infra' }]);
  assert.equal(summary.checks.find((item) => item.name === 'commands:check').failureClass, 'infra');
});

test('RF-A2-2: regras CRLF e LF dão o mesmo rulesHash; regras diferentes, outro hash', async () => {
  const root = await flowProject();
  await put(root, '.nano/model/rules.md', '# Regras\r\n\r\n1. Sempre rode o check.\r\n');
  const crlf = (await generateReceipt(root, { check, usageInfo: { usage: null, usageWarnings: [] } })).summary.harness.rulesHash;
  await put(root, '.nano/model/rules.md', '# Regras\n\n1. Sempre rode o check.\n');
  const lf = (await generateReceipt(root, { check, usageInfo: { usage: null, usageWarnings: [] } })).summary.harness.rulesHash;
  assert.equal(crlf, lf);
  assert.notEqual(lf, sha(DEFAULT_RULES));
});

test('RNF-04: via MCP o receipt traz harness e autonomy (mesma camada de fluxo da CLI)', async () => {
  const root = await flowProject();
  const result = await callTool(root, 'nano_generate_receipt', { issue: 'ISSUE-1', skipProjectCommands: true });
  assert.match(result.summary.harness.toolsHash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(result.summary.autonomy, { humanSteps: 0, unattendedMaxS: 0, gateFailures: {}, checks: 0 });
});

test('RF-A2-2: a linha do receipts.jsonl omite gates deriváveis de checks e o leitor os devolve', async () => {
  const root = await flowProject();
  const { summary } = await generateReceipt(root, { check, usageInfo: { usage: null, usageWarnings: [] } });
  const raw = JSON.parse((await readFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), 'utf8')).trim());
  assert.equal(raw.harness.gates, undefined);
  assert.equal(raw.harness.toolsHash, summary.harness.toolsHash);
  assert.deepEqual((await readReceipts(root)).at(-1).harness, summary.harness);
  const custom = { harness: { toolsHash: 'x', gates: ['outro'] }, checks: [] };
  assert.equal(expandLine(custom), custom, 'gates que não batem com checks ficam na linha');
  assert.equal(expandLine({ schemaVersion: '1.1' }).harness, undefined, 'receipt 1.1 segue sem harness');
  assert.deepEqual(activeGates([{ name: 'b' }, { name: 'a' }, { name: 'a' }, { name: 'function:x:1' }, {}]), ['a', 'b']);
});
