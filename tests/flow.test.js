import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorScore } from '../src/core/doctor.js';
import { overview } from '../src/core/overview.js';
import { runCheck } from '../src/core/checks.js';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { flowProject, readyIssue } from './flow-fixture.js';
import { oracleStrength } from '../src/core/oracle.js';
import { nextForDoctor } from '../src/core/next-doctor.js';
import { shapeDoctor, checkFlow, doctorFlow, startFlow, receiptFlow, usageForFlow, issueTier, rankFlow } from '../src/core/flow.js';
import { conciseOverview } from '../src/core/concise.js';
import { issueState, updateIssueState } from '../src/core/flow-state.js';

// Flow layer called directly (the MCP tools wrap these functions); the chain
// over MCP (CA-05, CA-01, CA-27) lives in mcp.test.js.

test('CA-02: doctor e overview concise reduzem ≥ 25% os bytes vs 1.5.0 (indentado, full) no próprio repo', async () => {
  const root = process.cwd();
  const doctor = await doctorScore(root);
  const oracle = await oracleStrength(root);
  const next = nextForDoctor(doctor, oracle);
  const baseDoctor = JSON.stringify(doctor, null, 2).length;
  const conciseDoctor = JSON.stringify(shapeDoctor(doctor, oracle, next, 'concise')).length;
  const data = await overview(root, { write: false });
  const baseOverview = JSON.stringify(data, null, 2).length;
  const conciseView = JSON.stringify(conciseOverview(data)).length;
  assert.ok(conciseDoctor <= baseDoctor * 0.75, `doctor ${conciseDoctor} vs ${baseDoctor}`);
  assert.ok(conciseView <= baseOverview * 0.75, `overview ${conciseView} vs ${baseOverview}`);
});

function keys(value, prefix = '') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([key, item]) => [`${prefix}${key}`, ...keys(item, `${prefix}${key}.`)]);
}

test('CA-03: detail full contém todas as chaves da saída 1.5.0', async () => {
  const root = await flowProject();
  const legacyCheck = await runCheck(root, { skipProjectCommands: true });
  const fullCheck = await checkFlow(root, { skipProjectCommands: true, detail: 'full' });
  for (const key of keys(legacyCheck)) assert.ok(keys(fullCheck).includes(key), `check full sem ${key}`);
  const fullDoctor = await doctorFlow(root, { detail: 'full' });
  for (const key of keys(await doctorScore(root))) assert.ok(keys(fullDoctor).includes(key), `doctor full sem ${key}`);
  const fullStart = await startFlow(root, { issueId: 'ISSUE-1', detail: 'full' });
  assert.match(fullStart.protocol, /ISSUE-1/, 'protocolo em prosa só em full');
  const conciseStart = await startFlow(root, { issueId: 'ISSUE-1' });
  assert.equal(conciseStart.protocol, undefined);
});

test('detail inválido é erro de input com os valores aceitos', async () => {
  const root = await flowProject();
  await assert.rejects(() => checkFlow(root, { skipProjectCommands: true, detail: 'verbose' }), /concise, full/);
});

test('CA-28: terceira rodada de CI numa tarefa com ci_rounds 2 leva a next humano', async () => {
  const root = await flowProject({ ceremony: 'ci_rounds: 2\n' });
  const args = { issue: 'ISSUE-1', skipProjectCommands: true, ciRound: true };
  await checkFlow(root, args);
  const second = await checkFlow(root, args);
  assert.notEqual(second.next[0].tool, null);
  const third = await checkFlow(root, args);
  assert.equal(third.next[0].tool, null);
  assert.match(third.next[0].why, /CI/);
});

test('receipt stats pela camada de fluxo só agrega: nenhum receipt é gerado', async () => {
  const root = await flowProject({ git: false });
  const stats = await receiptFlow(root, { stats: true });
  assert.equal(stats.status, 'skipped');
  assert.equal(stats.receipts ?? 0, 0);
  assert.ok(!(await readdir(path.join(root, '.nano'))).includes('receipts'), 'stats gerou receipt');
});

test('usageFrom do MCP fica confinado à raiz do projeto', async () => {
  const root = await flowProject({ git: false });
  await assert.rejects(() => usageForFlow(root, { usageFrom: '../fora.jsonl' }, {}), /fora da raiz/);
});

test('faixa da issue: a registrada no start vence a declarada; sem issue vale o default', async () => {
  const root = await flowProject({ git: false, issue: readyIssue({ labels: ['tier:trivial'] }) });
  assert.equal(await issueTier(root, 'ISSUE-1'), 'trivial');
  assert.equal(await issueTier(root, undefined), 'standard');
  await updateIssueState(root, 'ISSUE-1', (state) => ({ ...state, tier: 'complex' }));
  assert.equal(await issueTier(root, 'ISSUE-1'), 'complex');
});

test('RF-12: candidatos do best-of-N contam como tentativas da issue', async () => {
  const root = await flowProject({ git: false });
  for (const name of ['a', 'b']) await mkdir(path.join(root, name), { recursive: true });
  const result = await rankFlow(root, { issue: 'ISSUE-1', candidates: ['a', 'b'], skipProjectCommands: true });
  assert.equal(result.ranked.length, 2);
  assert.equal((await issueState(root, 'ISSUE-1')).candidates, 2);
});
