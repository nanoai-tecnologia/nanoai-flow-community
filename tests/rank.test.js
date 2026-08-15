import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rankCandidates } from '../src/core/rank.js';
import { callTool } from '../src/core/mcp.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-rank-'));

async function candidate(root, name, { valid, commands } = {}) {
  const base = path.join(root, name);
  await mkdir(path.join(base, '.nano', 'policies'), { recursive: true });
  if (valid) {
    await writeFile(path.join(base, '.nano', 'project.yml'), 'name: x\n');
    await writeFile(path.join(base, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
    await writeFile(path.join(base, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem runtime externo.\n');
    await writeFile(path.join(base, '.nano', 'policies', 'quality.yml'), 'schema_version: 1.0\nrules:\n');
  }
  if (commands) {
    await writeFile(path.join(base, '.nano', 'commands.json'), JSON.stringify({ commands }));
  }
  return name;
}

test('gera-N-filtra: candidato que passa vence o que falha', async () => {
  const root = await dir();
  await candidate(root, 'good', { valid: true });
  await candidate(root, 'bad', { valid: false });
  const result = await rankCandidates(root, { candidates: ['bad', 'good'], skipProjectCommands: true });
  assert.equal(result.winner.candidate, 'good');
  assert.equal(result.winner.status, 'passed');
  assert.equal(result.ranked[1].candidate, 'bad');
});

test('entre dois que passam, maior força de oráculo vence', async () => {
  const root = await dir();
  await candidate(root, 'weak', { valid: true });
  await candidate(root, 'strong', { valid: true, commands: { check: { command: 'make check' }, coverage: { command: 'make cov' }, e2e: { command: 'make e2e' }, audit: { command: 'npm audit' } } });
  const result = await rankCandidates(root, { candidates: ['weak', 'strong'], skipProjectCommands: true });
  assert.equal(result.winner.candidate, 'strong');
  assert.ok(result.winner.oracleScore > result.ranked[1].oracleScore);
});

test('tool MCP nano_rank_candidates devolve vencedor', async () => {
  const root = await dir();
  await candidate(root, 'good', { valid: true });
  await candidate(root, 'bad', { valid: false });
  const result = await callTool(root, 'nano_rank_candidates', { candidates: ['bad', 'good'], skipProjectCommands: true });
  assert.equal(result.winner.candidate, 'good');
});

test('sem candidatos: ranking vazio e sem vencedor', async () => {
  const root = await dir();
  const result = await rankCandidates(root, {});
  assert.deepEqual(result.ranked, []);
  assert.equal(result.winner, null);
});

test('ranking é determinístico: duas rodadas dão a mesma ordem', async () => {
  const root = await dir();
  await candidate(root, 'a', { valid: true });
  await candidate(root, 'b', { valid: true });
  const first = await rankCandidates(root, { candidates: ['a', 'b'], skipProjectCommands: true });
  const second = await rankCandidates(root, { candidates: ['a', 'b'], skipProjectCommands: true });
  assert.deepEqual(first.ranked.map((c) => c.candidate), second.ranked.map((c) => c.candidate));
});
