import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callTool } from '../src/core/mcp.js';

// CA-26 (spec 006): CLI and MCP parity for `memory build` and `receipt
// migrate`. The same fixture goes through `nanoctl` and through the
// consolidated `nano_receipt` tool; payload and files written must match.

const run = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/nanoctl.js', import.meta.url));
const failed = { name: 'git:branch-convention', status: 'failed', message: 'branch fora do padrão' };

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-parity-'));
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'name: x\n');
  for (const day of ['01', '05', '10']) {
    const id = `2026-11-${day}T10-00-00-000Z`;
    await mkdir(path.join(root, '.nano', 'receipts', id), { recursive: true });
    const summary = { schemaVersion: '1.0', receiptId: id, createdAt: `2026-11-${day}T10:00:00.000Z`, status: 'failed', checks: [failed] };
    await writeFile(path.join(root, '.nano', 'receipts', id, 'summary.json'), JSON.stringify(summary));
  }
  return root;
}

async function cli(root, ...args) {
  const { stdout } = await run(process.execPath, [bin, ...args], { cwd: root, env: { ...process.env, NANO_QUIET: '1' } });
  return JSON.parse(stdout);
}

const text = (root, ...rel) => readFile(path.join(root, ...rel), 'utf8');

test('CA-26: memory build pela CLI e por nano_receipt { memory: "build" } dá o mesmo resultado e os mesmos arquivos', async () => {
  const viaCli = await fixture();
  const viaMcp = await fixture();
  const cliResult = await cli(viaCli, 'memory', 'build');
  const mcpResult = await callTool(viaMcp, 'nano_receipt', { memory: 'build' });
  assert.equal(cliResult.status, 'built');
  assert.deepEqual(mcpResult, cliResult);
  assert.equal(await text(viaMcp, '.nano', 'memory', 'entries.jsonl'), await text(viaCli, '.nano', 'memory', 'entries.jsonl'));
  assert.equal(await text(viaMcp, '.nano', 'memory', 'index.md'), await text(viaCli, '.nano', 'memory', 'index.md'));
  assert.equal((await readdir(path.join(viaMcp, '.nano', 'receipts'))).length, 3, 'memory build não gera receipt');
});

test('CA-26: receipt migrate pela CLI e por nano_receipt { migrate: true } converte as mesmas pastas, de forma idempotente', async () => {
  const viaCli = await fixture();
  const viaMcp = await fixture();
  const cliResult = await cli(viaCli, 'receipt', 'migrate');
  const mcpResult = await callTool(viaMcp, 'nano_receipt', { migrate: true });
  assert.deepEqual(cliResult, { migrated: 3, skipped: 0, file: '.nano/receipts/receipts.jsonl' });
  assert.deepEqual(mcpResult, cliResult);
  assert.equal(await text(viaMcp, '.nano', 'receipts', 'receipts.jsonl'), await text(viaCli, '.nano', 'receipts', 'receipts.jsonl'));
  assert.equal((await cli(viaCli, 'receipt', 'migrate')).migrated, 0);
  assert.equal((await callTool(viaMcp, 'nano_generate_receipt', { migrate: true })).migrated, 0, 'alias antigo continua chamável');
  assert.equal((await readdir(path.join(viaMcp, '.nano', 'receipts'))).length, 4, 'pastas continuam lá');
});
