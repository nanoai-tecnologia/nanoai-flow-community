import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { declaredTier, tierGap, effectiveTier, minimumTier, measure, validTier } from '../src/core/tier.js';
import { CEREMONY_DEFAULTS, normalizeCeremony, readCeremony } from '../src/core/ceremony.js';
import { initProject } from '../src/core/init.js';
import { sync } from '../src/core/sync.js';
import { logOverride } from '../src/core/overrides.js';
import { releasedFindings } from '../src/core/tamper.js';
import { start } from '../src/core/start.js';
import { relaxForTier } from '../src/core/accept-tier.js';
import { nextForAccept } from '../src/core/next.js';
import { readyIssue, traceInput } from './flow-fixture.js';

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

// Core side of the tier flow; the same scenarios over MCP (nano_start,
// nano_run_check, nano_accept) live in mcp-surface.test.js.

test('CA-18 (core): override humano registrado libera o rebaixamento; faixa inválida é recusada', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-tier-'));
  const refused = effectiveTier('standard', 'trivial', await releasedFindings(root, 'ISSUE-1'));
  assert.equal(refused.tier, 'standard');
  assert.match(refused.refused, /override humano/);
  await logOverride(root, 'mudança de uma linha', { issue: 'ISSUE-1', finding: 'tier:trivial' });
  assert.equal(effectiveTier('standard', 'trivial', await releasedFindings(root, 'ISSUE-1')).tier, 'trivial');
  assert.throws(() => validTier('enorme'), /trivial, standard, complex/);
});

test('CA-15 (core): start de issue trivial dispensa critério e card; standard não', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-tier-'));
  const input = traceInput(readyIssue({ labels: ['tier:trivial'], acceptanceCriteria: [], column: 'Backlog' }));
  const trivial = await start(root, { issueId: 'ISSUE-1', input, write: false, tier: 'trivial' });
  assert.equal(trivial.ready, true);
  const standard = await start(root, { issueId: 'ISSUE-1', input, write: false, tier: 'standard' });
  assert.equal(standard.ready, false);
});

test('CA-15 (core): accept de issue trivial descarta as lacunas de card e assignee', () => {
  const gaps = [{ kind: 'started-without-assignee', severity: 'high' }, { kind: 'tier-underdeclared', severity: 'blocker' }];
  assert.deepEqual(relaxForTier(gaps, 'trivial').map((gap) => gap.kind), ['tier-underdeclared']);
  assert.equal(relaxForTier(gaps, 'standard').length, 2);
});

test('CA-16 (core): next do accept com faixa subdeclarada reentra na faixa mínima', () => {
  const gap = tierGap('ISSUE-1', 'trivial', diffOf([['a.js', 1], ['b.js', 1], ['c.js', 1], ['d.js', 1]]), ceremony);
  const next = nextForAccept({ status: 'failed', gaps: [gap] }, { issue: 'ISSUE-1' });
  assert.equal(next[0].tool, 'nano_start');
  assert.deepEqual(next[0].args, { issue: 'ISSUE-1', tier: 'standard' });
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
