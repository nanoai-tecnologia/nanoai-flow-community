import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dispatch, servedToolList } from '../src/core/mcp.js';
import { SURFACE } from '../src/core/mcp-surface.js';
import { contextMcpBudgetGate, MCP_BYTES } from '../src/core/context.js';
import { stableOrder, VOLATILE_KEYS } from '../src/core/concise.js';
import { flowProject } from './flow-fixture.js';

// Spec 007, A3: stable prefix of the MCP surface (CA-10, CA-11, CA-12).

delete process.env.NANO_SLOT_HELD;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (text) => createHash('sha256').update(text).digest('hex');
const empty = () => mkdtemp(path.join(tmpdir(), 'nano-prefix-'));

async function listHashes(root, times) {
  const hashes = [];
  for (let index = 0; index < times; index += 1) hashes.push(sha(JSON.stringify(await dispatch(root, { method: 'tools/list' }))));
  return hashes;
}

function childHashes(root, times) {
  const mcp = pathToFileURL(path.join(ROOT, 'src', 'core', 'mcp.js')).href;
  const script = `import { createHash } from 'node:crypto';
import { dispatch } from ${JSON.stringify(mcp)};
const out = [];
for (let i = 0; i < ${times}; i += 1) out.push(createHash('sha256').update(JSON.stringify(await dispatch(${JSON.stringify(root)}, { method: 'tools/list' }))).digest('hex'));
process.stdout.write(JSON.stringify(out));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }));
}

test('CA-10: dez chamadas de tools/list, em dois processos, produzem o mesmo hash', async () => {
  const root = await empty();
  const here = await listHashes(root, 10);
  const there = childHashes(root, 10);
  assert.equal(new Set([...here, ...there]).size, 1, JSON.stringify({ here, there }));
});

test('CA-10: tools/list tem o mesmo hash na Community e na Enterprise (mesmo nível de oferta)', async () => {
  const community = await empty();
  const enterprise = await empty();
  await mkdir(path.join(enterprise, '.nano-pro'), { recursive: true });
  await writeFile(path.join(enterprise, '.nano-pro', 'config.json'), '{}');
  assert.deepEqual(await listHashes(enterprise, 2), await listHashes(community, 2));
});

test('CA-11: context:mcp-budget passa no tamanho atual (padrão 8.540 bytes, definido no código)', async () => {
  const gate = await contextMcpBudgetGate(await empty(), { rules: {} });
  assert.equal(MCP_BYTES, 8540);
  assert.equal(gate.status, 'passed');
  assert.equal(gate.limit, 8540);
  assert.equal(gate.bytes, Buffer.byteLength(JSON.stringify(servedToolList(ROOT))));
  assert.ok(gate.bytes <= 8540, `${gate.bytes}`);
});

test('CA-11: context:mcp-budget reprova quando uma descrição cresce acima do limite', async () => {
  const root = await empty();
  const tool = SURFACE.find((item) => item.name === 'nano_check');
  const original = tool.description;
  const { bytes } = await contextMcpBudgetGate(root, { rules: {} });
  try {
    tool.description = `${original} ${'x'.repeat(8540 - bytes)}`;
    const gate = await contextMcpBudgetGate(root, { rules: {} });
    assert.equal(gate.status, 'failed');
    assert.equal(gate.bytes, 8541);
    assert.match(gate.message, /8541 bytes \(limite 8540\)/);
    assert.match(gate.fix[0], /decisão humana/);
  } finally {
    tool.description = original;
  }
  assert.equal((await contextMcpBudgetGate(root, { rules: {} })).status, 'passed');
});

test('CA-11: limite vem de context_budget.mcp_bytes do quality.yml', async () => {
  const root = await empty();
  const { bytes } = await contextMcpBudgetGate(root, { rules: {} });
  assert.equal((await contextMcpBudgetGate(root, { rules: { context_budget: { enabled: true, mcp_bytes: bytes - 1 } } })).status, 'failed');
  assert.equal((await contextMcpBudgetGate(root, { rules: { context_budget: { enabled: true, mcp_bytes: bytes } } })).status, 'passed');
});

test('CA-11: descrições das tools seguem curtas, com propósito e quando usar', () => {
  for (const tool of servedToolList(ROOT)) {
    assert.ok(tool.description.length <= 130, `${tool.name}: ${tool.description.length}`);
    assert.match(tool.description, /\b(?:Use|Rode)\b/, `${tool.name}: falta quando usar`);
  }
});

// Every object: once a volatile key shows up, only volatile keys follow.
function assertVolatileLast(value, where = '$') {
  if (Array.isArray(value)) return value.forEach((item, index) => assertVolatileLast(item, `${where}[${index}]`));
  if (value === null || typeof value !== 'object') return;
  const keys = Object.keys(value);
  const first = keys.findIndex((key) => VOLATILE_KEYS.includes(key));
  if (first >= 0) assert.ok(keys.slice(first).every((key) => VOLATILE_KEYS.includes(key)), `${where}: ${keys.join(', ')}`);
  for (const key of keys) assertVolatileLast(value[key], `${where}.${key}`);
}

const text = (response) => {
  assert.notEqual(response.isError, true, response.content?.[0]?.text);
  return response.content[0].text;
};

test('CA-12: resposta de nano_check (comando pesado) tem os campos voláteis depois de todos os outros', async () => {
  const dir = await empty();
  const slots = path.join(dir, 'slots').replace(/\\/g, '/');
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), `project:\n  name: prefixo\nresources:\n  slots_dir: ${slots}\n`);
  await writeFile(path.join(dir, '.nano', 'commands.yml'), 'commands:\n  pesado:\n    command: node -v\n    safe: true\n    heavy: true\n');
  const answer = JSON.parse(text(await dispatch(dir, { method: 'tools/call', params: { name: 'nano_check', arguments: { action: 'command', name: 'pesado' } } })));
  const keys = Object.keys(answer);
  assert.ok(keys.includes('queuedMs'), keys.join(', '));
  assert.equal(keys.at(-1), 'queuedMs');
  assert.deepEqual(keys.slice(0, -1), keys.slice(0, -1).sort(), 'demais chaves em ordem estável');
  assertVolatileLast(answer);
});

test('CA-12: resposta do check completo de nano_check segue ordem estável e é byte-idêntica entre chamadas', async () => {
  const root = await flowProject();
  const call = async () => text(await dispatch(root, { method: 'tools/call', params: { name: 'nano_check', arguments: { detail: 'full', skipProjectCommands: true } } }));
  const first = await call();
  assertVolatileLast(JSON.parse(first));
  assert.equal(await call(), first);
});

test('stableOrder ordena chaves, põe voláteis no fim e independe da ordem de construção', () => {
  const a = stableOrder({ status: 'ok', at: 't', nested: { ms: 3, name: 'x', durationMs: 1 }, list: [{ queuedMs: 1, b: 2, a: 1 }], timeoutExtendedS: 2 });
  const b = stableOrder({ timeoutExtendedS: 2, list: [{ a: 1, b: 2, queuedMs: 1 }], at: 't', nested: { durationMs: 1, name: 'x', ms: 3 }, status: 'ok' });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(Object.keys(a), ['list', 'nested', 'status', 'at', 'timeoutExtendedS']);
  assert.deepEqual(Object.keys(a.nested), ['name', 'ms', 'durationMs']);
  assert.deepEqual(Object.keys(a.list[0]), ['a', 'b', 'queuedMs']);
  const date = new Date(0);
  assert.equal(stableOrder(date), date);
});
