import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { legacyToolList as toolList, callTool } from '../src/core/mcp.js';
import { CAPABILITIES } from '../src/core/capabilities.js';
import { flowProject, put } from './flow-fixture.js';
import { SENTINEL, USAGE, transcriptLines } from './usage-fixture.js';
import { project } from './affected-fixture.js';

// CA-20: every new parameter of spec 005 exists on both surfaces — as a property
// of the MCP tool schema and as a flag in the CLI help of the same capability.

export const FLOW_PARAMS = [
  ['nano_run_check', 'detail', '--detail'],
  ['nano_run_check', 'issue', '--issue'],
  ['nano_run_check', 'ciRound', '--ci-round'],
  ['nano_doctor', 'detail', '--detail'],
  ['nano_overview', 'detail', '--detail'],
  ['nano_start', 'detail', '--detail'],
  ['nano_accept', 'issue', '--issue'],
  ['nano_generate_receipt', 'issue', '--issue'],
  ['nano_generate_receipt', 'usageFrom', '--usage-from'],
  ['nano_generate_receipt', 'stats', 'receipt stats'],
  ['nano_generate_receipt', 'by', '--by'],
  ['nano_generate_receipt', 'since', '--since'],
  ['nano_start', 'tier', '--tier']
];

for (const [tool, param, flag] of FLOW_PARAMS) {
  test(`paridade spec 005: ${tool}.${param} ↔ ${flag}`, () => {
    const schema = toolList().find((item) => item.name === tool)?.inputSchema;
    assert.ok(schema?.properties?.[param], `${tool} sem ${param}`);
    const capability = CAPABILITIES.find((item) => item.mcp.includes(tool));
    assert.ok(capability.help.includes(flag), `help de ${capability.name} sem ${flag}`);
  });
}

test('detail é enum curto concise|full nas tools que o aceitam', () => {
  for (const tool of toolList().filter((item) => item.inputSchema.properties.detail)) {
    assert.deepEqual(tool.inputSchema.properties.detail.enum, ['concise', 'full'], tool.name);
  }
});

// Flow tools called through MCP: the unit tests exercise the core directly and
// these keep the same checks on the MCP path (nano_generate_receipt,
// nano_rank_candidates, nano_run_check, nano_overview).

async function storedReceipt(root, id, summary) {
  const dest = path.join(root, '.nano', 'receipts', id);
  await mkdir(dest, { recursive: true });
  await writeFile(path.join(dest, 'summary.json'), JSON.stringify({ schemaVersion: '1.1', receiptId: id, createdAt: '2026-11-21T10:00:00.000Z', ...summary }));
}

const ok = { status: 'passed', capabilities: { accept: { status: 'passed' } } };
const usage = (input) => ({ source: 'file', models: ['model-a'], turns: 10, toolCalls: 3, attempts: 1, tokens: { input, output: 100, cacheRead: input, cacheWrite: 0 }, cost: { currency: 'USD', amount: input / 1000 } });

test('MCP: nano_generate_receipt { stats: true } devolve a agregação sem gerar receipt', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-stats-'));
  await storedReceipt(root, 'r1', { ...ok, issue: 'I-1', usage: usage(1000) });
  const stats = await callTool(root, 'nano_generate_receipt', { stats: true });
  assert.equal(stats.status, 'passed');
  assert.equal((await readdir(path.join(root, '.nano', 'receipts'))).length, 1);
  assert.ok(await readFile(path.join(root, '.nano', 'receipts', 'r1', 'summary.json'), 'utf8'));
});

async function candidate(root, name, { valid } = {}) {
  const base = path.join(root, name);
  await mkdir(path.join(base, '.nano', 'policies'), { recursive: true });
  if (!valid) return name;
  await writeFile(path.join(base, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(base, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(base, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem runtime externo.\n');
  await writeFile(path.join(base, '.nano', 'policies', 'quality.yml'), 'schema_version: 1.0\nrules:\n');
  return name;
}

test('tool MCP nano_rank_candidates devolve vencedor', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-rank-'));
  await candidate(root, 'good', { valid: true });
  await candidate(root, 'bad', { valid: false });
  const result = await callTool(root, 'nano_rank_candidates', { candidates: ['bad', 'good'], skipProjectCommands: true });
  assert.equal(result.winner.candidate, 'good');
});

test('CA-18 (MCP): nano_generate_receipt repassa decisions para agent-decisions.md', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nreceipts:\n  layout: dir\n');
  const decisions = [{ what: 'Usar JSONL', why: 'append barato', files: ['src/core/receipt.js'] }];
  const withDecisions = await callTool(root, 'nano_generate_receipt', { skipProjectCommands: true, decisions });
  const text = await readFile(path.join(withDecisions.dir, 'agent-decisions.md'), 'utf8');
  assert.match(text, /Usar JSONL/);
  assert.match(text, /append barato/);
  assert.deepEqual(withDecisions.summary.decisions, decisions);
});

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
  assert.equal(result.summary.schemaVersion, '1.4'); // receipt 1.4 (spec 008 F1-RCP) is additive over 1.3, itself additive over 1.2 and 1.1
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

test('CA-09: sem adapter → usage null + usageReason, receipt continua passed', async () => {
  const root = await flowProject();
  const { result } = await receiptSummary(root);
  assert.equal(result.summary.usage, null);
  assert.match(result.summary.usageReason, /usage\.adapter/);
  assert.equal(result.summary.status, 'passed');
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('nano_overview { graph } e nano_run_check { affected } expõem grafo e afetados via MCP', async () => {
  const result = await callTool(ROOT, 'nano_overview', { graph: { query: 'deps', target: 'src/core/runner.js' } });
  assert.ok(result.graph.files.includes('src/core/commands.js'));
  const dir = await project();
  const check = await callTool(dir, 'nano_run_check', { affected: true });
  assert.equal(check.affected.mode, 'affected');
});
