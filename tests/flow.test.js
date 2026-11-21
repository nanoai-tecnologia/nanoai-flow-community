import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatch, callTool } from '../src/core/mcp.js';
import { doctorScore } from '../src/core/doctor.js';
import { overview } from '../src/core/overview.js';
import { runCheck } from '../src/core/checks.js';
import { flowProject } from './flow-fixture.js';
import { oracleStrength } from '../src/core/oracle.js';
import { nextForDoctor } from '../src/core/next-doctor.js';
import { shapeDoctor } from '../src/core/flow.js';
import { conciseOverview } from '../src/core/concise.js';

// CA-05: an agent that only chains next[0] from nano_start reaches
// nano_generate_receipt without an out-of-order call. No LLM: the "agent" is
// this loop.
async function followNext(root, first) {
  const trail = [];
  let step = first;
  for (let guard = 0; step && guard < 8; guard += 1) {
    trail.push(step.tool);
    const result = await callTool(root, step.tool, step.args);
    step = result.next?.[0];
    if (step && step.tool === null) throw new Error(`parou em humano: ${step.why}`);
  }
  return trail;
}

// Since M5 `next` points at the consolidated surface.
const ORDER = ['nano_start', 'nano_check', 'nano_accept', 'nano_receipt'];

function assertInOrder(trail) {
  const positions = trail.map((tool) => ORDER.indexOf(tool));
  for (let i = 1; i < positions.length; i += 1) assert.ok(positions[i] >= positions[i - 1], `fora de ordem: ${trail.join(' → ')}`);
  assert.equal(trail.at(-1), 'nano_receipt');
}

test('CA-05: encadear só next[0] vai do start ao receipt sem chamada fora de ordem', async () => {
  const root = await flowProject();
  const trail = await followNext(root, { tool: 'nano_start', args: { issueId: 'ISSUE-1' } });
  assert.deepEqual(trail, ORDER);
});

test('CA-05/CA-24: com require_verification_proof o encadeamento continua em ordem e termina no receipt', async () => {
  const root = await flowProject({ requireProof: true });
  const trail = await followNext(root, { tool: 'nano_run_check', args: { issue: 'ISSUE-1', skipProjectCommands: true } });
  assertInOrder(trail);
  assert.equal(trail[1], 'nano_check', 'check rápido sem prova leva ao check completo');
});

test('CA-01: toda resposta MCP é JSON compacto (sem indentação)', async () => {
  const root = await flowProject();
  for (const [name, args] of [['nano_doctor', {}], ['nano_run_check', { skipProjectCommands: true }], ['nano_start', { issueId: 'ISSUE-1' }], ['nano_list_commands', {}]]) {
    const result = await dispatch(root, { method: 'tools/call', params: { name, arguments: args } });
    const text = result.content[0].text;
    assert.ok(!text.includes('\n'), `${name}: tem quebra de linha`);
    assert.equal(text, JSON.stringify(JSON.parse(text)), `${name}: não está compacto`);
  }
});

test('CA-02: doctor e overview concise reduzem ≥ 25% os bytes vs 1.5.0 (indentado, full) no próprio repo', async () => {
  const root = process.cwd();
  const doctor = await doctorScore(root, { basic: true });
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
  const fullCheck = await callTool(root, 'nano_run_check', { skipProjectCommands: true, detail: 'full' });
  for (const key of keys(legacyCheck)) assert.ok(keys(fullCheck).includes(key), `check full sem ${key}`);
  const fullDoctor = await callTool(root, 'nano_doctor', { detail: 'full' });
  for (const key of keys(await doctorScore(root, { basic: true }))) assert.ok(keys(fullDoctor).includes(key), `doctor full sem ${key}`);
  const fullStart = await callTool(root, 'nano_start', { issueId: 'ISSUE-1', detail: 'full' });
  assert.match(fullStart.protocol, /ISSUE-1/, 'protocolo em prosa só em full');
  const conciseStart = await callTool(root, 'nano_start', { issueId: 'ISSUE-1' });
  assert.equal(conciseStart.protocol, undefined);
});

test('detail inválido é erro de input com os valores aceitos', async () => {
  const root = await flowProject();
  await assert.rejects(() => callTool(root, 'nano_run_check', { skipProjectCommands: true, detail: 'verbose' }), /concise, full/);
});

test('CA-28: terceira rodada de CI numa tarefa com ci_rounds 2 leva a next humano', async () => {
  const root = await flowProject({ ceremony: 'ci_rounds: 2\n' });
  const args = { issue: 'ISSUE-1', skipProjectCommands: true, ciRound: true };
  await callTool(root, 'nano_run_check', args);
  const second = await callTool(root, 'nano_run_check', args);
  assert.notEqual(second.next[0].tool, null);
  const third = await callTool(root, 'nano_run_check', args);
  assert.equal(third.next[0].tool, null);
  assert.match(third.next[0].why, /CI/);
});

test('CA-27: três falhas seguidas do mesmo gate geram a dica de escalonamento', async () => {
  const root = await flowProject();
  const { writeFile } = await import('node:fs/promises');
  await writeFile(`${root}/.nano/commands.yml`, 'commands:\n  check:\n    command: node -e "process.exit(3)"\n    safe: true\n');
  const results = [];
  for (let i = 0; i < 3; i += 1) results.push(await callTool(root, 'nano_run_check', { issue: 'ISSUE-1' }));
  assert.equal(results[0].next[0].tool, 'nano_check');
  assert.ok(results[0].next[0].fix.length >= 1);
  assert.equal(results[2].next[0].tool, null);
  assert.match(results[2].next[0].why, /escalar/);
});
