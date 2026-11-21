import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { callTool } from '../src/core/mcp.js';
import { declaredTier, tierGap, effectiveTier, minimumTier, measure } from '../src/core/tier.js';
import { CEREMONY_DEFAULTS, normalizeCeremony, readCeremony } from '../src/core/ceremony.js';
import { logOverride } from '../src/core/overrides.js';
import { initProject } from '../src/core/init.js';
import { sync } from '../src/core/sync.js';
import { flowProject, readyIssue, put } from './flow-fixture.js';

const ceremony = normalizeCeremony({});
const diffOf = (files) => ({ base: 'x', files: files.map(([p, lines]) => ({ path: p, status: 'M', added: lines, deleted: 0 })), lines: files.reduce((s, [, l]) => s + l, 0) });

test('CA-14: sem tier assume standard; campo tier e label tier:trivial são reconhecidos', () => {
  assert.equal(declaredTier({ labels: [] }, ceremony), 'standard');
  assert.equal(declaredTier({ tier: 'complex', labels: [] }, ceremony), 'complex');
  assert.equal(declaredTier({ labels: ['feat', 'tier:trivial'] }, ceremony), 'trivial');
  assert.equal(declaredTier({ labels: ['tier:gigante'] }, ceremony), 'standard');
});

test('CA-16: 4 arquivos em issue trivial → tier-underdeclared com minimum standard', () => {
  const gap = tierGap('I-1', 'trivial', diffOf([['a.js', 1], ['b.js', 1], ['c.js', 1], ['d.js', 1]]), ceremony);
  assert.equal(gap.kind, 'tier-underdeclared');
  assert.equal(gap.severity, 'blocker');
  assert.deepEqual({ declared: gap.evidence.declared, minimum: gap.evidence.minimum, files: gap.evidence.files }, { declared: 'trivial', minimum: 'standard', files: 4 });
  assert.match(gap.fix[0], /nano_start/);
});

test('CA-17: tocar schemas/** em trivial reprova mesmo com 1 arquivo e 2 linhas', () => {
  const gap = tierGap('I-1', 'trivial', diffOf([['schemas/receipt.schema.json', 2]]), ceremony);
  assert.equal(gap.evidence.minimum, 'standard');
  assert.deepEqual(gap.evidence.sensitive, ['schemas/receipt.schema.json']);
});

test('limites: linhas acima de standard exigem complex; diff dentro da faixa não gera gap', () => {
  assert.equal(minimumTier(measure(diffOf([['a.js', 700]]), ceremony), ceremony), 'complex');
  assert.equal(tierGap('I-1', 'trivial', diffOf([['a.js', 10]]), ceremony), null);
  assert.equal(tierGap('I-1', 'standard', null, ceremony), null);
});

test('CA-18: rebaixar faixa exige override humano registrado', () => {
  assert.deepEqual(effectiveTier('standard', 'complex', new Set()), { tier: 'complex', source: 'raised' });
  const refused = effectiveTier('standard', 'trivial', new Set());
  assert.equal(refused.tier, 'standard');
  assert.match(refused.refused, /override humano/);
  assert.equal(effectiveTier('standard', 'trivial', new Set(['tier:trivial'])).tier, 'trivial');
});

test('CA-18 (MCP): nano_start sem override mantém a faixa; com override rebaixa', async () => {
  const root = await flowProject();
  const kept = await callTool(root, 'nano_start', { issueId: 'ISSUE-1', tier: 'trivial' });
  assert.equal(kept.tier, 'standard');
  assert.match(kept.tierRefused, /override humano/);
  await logOverride(root, 'mudança de uma linha', { issue: 'ISSUE-1', finding: 'tier:trivial' });
  const lowered = await callTool(root, 'nano_start', { issueId: 'ISSUE-1', tier: 'trivial' });
  assert.equal(lowered.tier, 'trivial');
  await assert.rejects(() => callTool(root, 'nano_start', { issueId: 'ISSUE-1', tier: 'enorme' }), /trivial, standard, complex/);
});

test('CA-15: faixa trivial — check + receipt bastam; start não exige critério nem card', async () => {
  const root = await flowProject({ issue: readyIssue({ labels: ['tier:trivial'], acceptanceCriteria: [], column: 'Backlog' }) });
  const started = await callTool(root, 'nano_start', { issueId: 'ISSUE-1' });
  assert.equal(started.ready, true);
  assert.equal(started.tier, 'trivial');
  assert.equal(started.next[0].tool, 'nano_run_check');
  const check = await callTool(root, 'nano_run_check', { issue: 'ISSUE-1' });
  assert.equal(check.status, 'passed', JSON.stringify(check.failed));
  assert.equal(check.next[0].tool, 'nano_generate_receipt');
  const receipt = await callTool(root, 'nano_generate_receipt', { issue: 'ISSUE-1' });
  assert.equal(receipt.summary.status, 'passed');
  assert.deepEqual(receipt.next, []);
});

test('CA-15: accept de issue trivial não cobra card/assignee', async () => {
  const root = await flowProject({ issue: readyIssue({ labels: ['tier:trivial'], started: true, assignees: [] }) });
  const report = await callTool(root, 'nano_accept', { issue: 'ISSUE-1' });
  assert.ok(!report.gaps.some((gap) => gap.kind === 'started-without-assignee'), JSON.stringify(report.gaps));
});

test('CA-16 (fluxo): accept mede o diff e devolve next para reentrar na faixa mínima', async () => {
  const root = await flowProject({ issue: readyIssue({ labels: ['tier:trivial'] }) });
  for (const name of ['a', 'b', 'c', 'd']) await put(root, `src/${name}.js`, 'export default 1;\n');
  const report = await callTool(root, 'nano_accept', { issue: 'ISSUE-1' });
  const gap = report.gaps.find((item) => item.kind === 'tier-underdeclared');
  assert.equal(gap.evidence.minimum, 'standard');
  assert.equal(report.next[0].tool, 'nano_start');
  assert.deepEqual(report.next[0].args, { issue: 'ISSUE-1', tier: 'standard' });
});

test('CA-19: init emite ceremony.yml com defaults e sync propõe em projeto existente', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(path.join(tmpdir(), 'nano-ceremony-'));
  await initProject(root, { yes: true });
  const text = await readFile(path.join(root, '.nano/policies/ceremony.yml'), 'utf8');
  assert.match(text, /default_tier: standard/);
  assert.deepEqual(await readCeremony(root), normalizeCeremony(CEREMONY_DEFAULTS));
  await rm(path.join(root, '.nano/policies/ceremony.yml'));
  const plan = await sync(root, {});
  assert.ok(JSON.stringify(plan).includes('.nano/policies/ceremony.yml'), 'sync deve propor o ceremony.yml');
});
