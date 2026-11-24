import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { evolveScan, evolveVerify } from '../src/core/evolution.js';
import { buildProposal } from '../src/core/evolution-proposals.js';
import { measure, metricSource } from '../src/core/evolution-measure.js';
import { signatureOf } from '../src/core/failure-log.js';
import { fitness, wilson, tInterval, compareIntervals, matrixFitnessInput, receiptFindings, NOISE } from '../src/core/evolution-stats.js';
import { BIN, NOW, DAY, ago, project, receipt, writeReceipts, writeRuns, readJsonl, failureProject, failing, output, CHECK, MATRIX } from './evolution-fixture.js';

// Spec 007 wave C, C1 (wave-c/C1-auto-evolucao.md): verify, fitness, lineage
// and the CLI. Kept off start.js on purpose: this file stays out of the
// runner.js import window (graph-engine CA-14).


async function windowProject() {
  const root = await project();
  const t0 = NOW - 8 * DAY;
  const at = (offset) => new Date(t0 + offset * 3600000).toISOString();
  const gate = (name, failed) => ({ name, status: failed ? 'failed' : 'passed', ...(failed ? { failureClass: 'code' } : {}) });
  const before = Array.from({ length: 12 }, (_, i) => receipt(`b${String(i).padStart(2, '0')}`, { issue: `O-${i}`, createdAt: at(-(i + 1)), checks: [gate('commands:check', i < 10), ...(i < 6 ? [gate('static', i < 4)] : [])] }));
  const after = Array.from({ length: 12 }, (_, i) => receipt(`c${String(i).padStart(2, '0')}`, { issue: `P-${i}`, status: i < 2 ? 'failed' : 'passed', createdAt: at(i + 1), checks: [gate('commands:check', false), ...(i < 6 ? [gate('static', i < 2)] : [])] }));
  const own = ['EVO-A', 'EVO-B'].map((issue) => receipt(`a-${issue}`, { issue, status: 'passed', createdAt: new Date(t0).toISOString() }));
  await writeReceipts(root, [...before, ...after, ...own]);
  for (const [id, gateName] of [['EVO-A', 'commands:check'], ['EVO-B', 'static']]) {
    const proposal = buildProposal({ key: id, kind: 'failure', title: id, evidence: { count: 10, receipts: ['b00'] }, prediction: { metric: `gate_failure_rate:${gateName}`, direction: 'down', delta: 0.3, window: 7 } }, ago(9));
    proposal.issues[0].id = id;
    await mkdir(path.join(root, '.nano', 'evolution', 'proposals'), { recursive: true });
    await writeFile(path.join(root, '.nano', 'evolution', 'proposals', `${id}.json`), JSON.stringify(proposal));
  }
  return { root, t0 };
}

test('CA-C1-8/CA-C1-10: verify confirma ganho fora do ruído, refuta ganho no ruído (revert humano) e espera a janela', async () => {
  const { root, t0 } = await windowProject();
  const early = await evolveVerify(root, { issue: 'EVO-A', now: t0 + 3 * DAY });
  assert.equal(early.verdict, 'pending');
  assert.equal(early.recorded, false);
  assert.match(early.reason, /janela termina/);
  const confirmed = await evolveVerify(root, { issue: 'EVO-A', now: NOW });
  assert.equal(confirmed.verdict, 'confirmed');
  assert.equal(confirmed.recommendation, 'keep');
  assert.equal(confirmed.metrics.samples.before, 12);
  assert.deepEqual(confirmed.next, []);
  const refuted = await evolveVerify(root, { issue: 'EVO-B', now: NOW });
  assert.equal(refuted.verdict, 'refuted');
  assert.equal(refuted.recommendation, 'revert');
  assert.equal(refuted.metrics.verdict, NOISE);
  assert.equal(refuted.next[0].tool, null);
  assert.match(refuted.next[0].why, /reverta/);
  const variants = await readJsonl(path.join(root, '.nano', 'evolution', 'variants.jsonl'));
  assert.deepEqual(variants.map((line) => [line.id, line.verdict]), [['EVO-A', 'confirmed'], ['EVO-B', 'refuted']], 'aceita e rejeitada ficam; pending não');
  assert.ok(variants.every((line) => line.prediction && line.metrics && line.fitness && 'diff' in line));
});

test('CA-C1-8: métricas de receipts por assinatura, passos humanos e custo; métrica desconhecida fica pendente', () => {
  const t0 = NOW - 8 * DAY;
  const at = (hours) => new Date(t0 + hours * 3600000).toISOString();
  const before = Array.from({ length: 8 }, (_, i) => ({ ...failing(`b${i}`, `O-${i}`, 0, 7), createdAt: at(-(i + 1)), autonomy: { humanSteps: 3 + (i % 2) }, usage: { cost: { amount: 1 + i / 10 } } }));
  const after = Array.from({ length: 8 }, (_, i) => receipt(`c${i}`, { issue: `P-${i}`, status: 'passed', createdAt: at(i + 1), autonomy: { humanSteps: i % 2 }, usage: { cost: { amount: 0.2 + i / 100 } } }));
  const ctx = { root: '.', now: NOW, receipts: [...before, ...after, receipt('own', { issue: 'EVO-S', status: 'passed', createdAt: at(0) })], issue: 'EVO-S', signature: signatureOf({ ...CHECK, result: output(7) }, '.'), found: {}, evidence: {} };
  const down = (metric) => measure({ metric, direction: 'down', delta: 0.3, window: 7 }, ctx);
  assert.equal(down('signature_rate:EVO-S').verdict, 'ganho');
  assert.equal(down('human_steps').verdict, 'ganho');
  assert.equal(down('billed_cost').verdict, 'ganho');
  assert.match(down('tokens_magicos').pending, /métrica desconhecida/);
  assert.equal(metricSource('pass', MATRIX), 'eval');
  assert.equal(metricSource('lever-unmeasured', null), 'count');
});

async function proposalIn(root, id, prediction, evidence = { count: 2, sources: ['matrix.json'] }) {
  const proposal = buildProposal({ key: id, kind: 'eval-regression', title: id, evidence, prediction }, ago(9));
  proposal.issues[0].id = id;
  await mkdir(path.join(root, '.nano', 'evolution', 'proposals'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'evolution', 'proposals', `${id}.json`), JSON.stringify(proposal));
}

test('CA-C1-9/CA-C1-11: verify usa o veredito do matrix.json, a fitness lexicográfica e a contagem da auto-inspeção', async () => {
  const root = await project({ projectYml: 'evolution:\n  eval_results: matrix.json\n' });
  await writeRuns(root, [{ at: ago(1), command: 'check', ms: 10, code: 0 }]);
  const noLoss = { ...MATRIX, comparisons: [{ ...MATRIX.comparisons[0], verdict: NOISE }, MATRIX.comparisons[1]] };
  await writeFile(path.join(root, 'matrix.json'), JSON.stringify(noLoss));
  await proposalIn(root, 'EVO-C', { metric: 'costUsd', direction: 'down', delta: 0.3, window: 7, task: 'Total', candidate: 'v2' });
  const cost = await evolveVerify(root, { issue: 'EVO-C', now: NOW });
  assert.equal(cost.verdict, 'confirmed');
  assert.equal(cost.fitness.verdict, 'better');
  await writeFile(path.join(root, 'matrix.json'), JSON.stringify(MATRIX));
  const regressed = await evolveVerify(root, { issue: 'EVO-C', now: NOW });
  assert.equal(regressed.verdict, 'refuted', 'ganho de custo não compensa perda de qualidade');
  assert.equal(regressed.fitness.stage, 'quality');
  await proposalIn(root, 'EVO-D', { metric: 'command-never-run', direction: 'down', delta: 0.5, window: 7 }, { count: 2, items: ['lint', 'e2e'] });
  const count = await evolveVerify(root, { issue: 'EVO-D', now: NOW });
  assert.equal(count.metrics.source, 'count');
  assert.deepEqual([count.metrics.moved, count.metrics.delta.rel], ['down', -1], 'contagem 2 → 0 medida contra a evidência');
  assert.equal(count.verdict, 'refuted', 'fitness do matrix com perda reprova também a contagem');
  await assert.rejects(() => evolveVerify(root, { issue: 'EVO-X' }), /não encontrada/);
  await assert.rejects(() => evolveVerify(root, {}), /--issue/);
});

test('CA-C1-11: fitness em ordem estrita, regra do ruído e compliance', () => {
  const loss = { metric: 'pass', task: 'T1', verdict: 'perda' };
  const gain = { metric: 'costUsd', task: 'Total', verdict: 'ganho' };
  assert.deepEqual([fitness({ quality: [loss], efficiency: [gain] }).ok, fitness({ quality: [loss], efficiency: [gain] }).stage], [false, 'quality']);
  assert.equal(fitness({ findings: ['oracle:tamper (r1)'], efficiency: [gain] }).stage, 'compliance');
  assert.deepEqual([fitness({ efficiency: [{ ...gain, verdict: NOISE }] }).verdict, fitness({ efficiency: [{ ...gain, verdict: NOISE }] }).ok], ['neutral', true]);
  assert.equal(fitness({ efficiency: [gain] }).verdict, 'better');
  assert.equal(fitness({ efficiency: [{ ...gain, verdict: 'perda' }] }).ok, false);
  assert.equal(fitness({ quality: [{ ...loss, verdict: 'ganho' }], efficiency: [{ ...gain, verdict: 'perda' }] }).verdict, 'better');
  assert.equal(fitness({ heldOut: ['T9'], measuredTasks: ['T1'] }).reason, 'held-out ausente na medição: T9');
  assert.deepEqual(matrixFitnessInput({ ...MATRIX, warnings: ['2 execução(ões) com acesso aos oráculos excluída(s): x'] }, 'v2').findings.length, 1);
  assert.deepEqual(receiptFindings([receipt('r9', { checks: [{ name: 'oracle:snapshot', status: 'failed' }, { name: 'static', status: 'failed' }] })]), ['oracle:snapshot (r9)']);
  assert.equal(compareIntervals(wilson(4, 6), wilson(2, 6), 'lower').verdict, NOISE);
  assert.equal(compareIntervals(wilson(10, 12), wilson(0, 12), 'lower').verdict, 'ganho');
  assert.deepEqual(tInterval([5]), { n: 1, mean: 5, lo: null, hi: null });
  assert.equal(wilson(0, 0).mean, null);
});

function git(root, args) {
  return execFileSync('git', ['-c', 'user.email=evo@test', '-c', 'user.name=evo', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}

test('CA-C1-12/CA-C1-10: diff da variante que toca policy é blocked; linhagem com commit pai e diff', async () => {
  const { root } = await failureProject();
  git(root, ['init', '-q']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'base']);
  const scan = await evolveScan(root, { now: NOW });
  const id = scan.gaps.find((gap) => gap.kind === 'failure').id;
  const parent = git(root, ['rev-parse', 'HEAD']);
  const harness = await evolveVerify(root, { issue: id, now: NOW });
  assert.equal(harness.verdict, 'pending', 'sem mudança protegida: segue a medição');
  await mkdir(path.join(root, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'policies', 'quality.yml'), 'rules: {}\n');
  git(root, ['add', '.nano/policies/quality.yml']);
  git(root, ['commit', '-q', '-m', 'policy']);
  const blocked = await evolveVerify(root, { issue: id, now: NOW });
  assert.equal(blocked.verdict, 'blocked');
  assert.equal(blocked.recommendation, 'human-review');
  assert.equal(blocked.parent.commit, parent);
  assert.equal(blocked.diff, `${parent}..${git(root, ['rev-parse', 'HEAD'])}`);
  assert.match(blocked.next[0].why, /revisão humana/);
});

test('CA-C1-13: CLI evolve scan/verify e --help com a agenda do projeto', async () => {
  const { root } = await failureProject();
  const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: root, encoding: 'utf8' });
  const cli = run(['evolve', 'scan', '--top', '1']);
  assert.equal(cli.status, 0, cli.stderr);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.gaps.length, 1);
  assert.equal(parsed.gaps[0].id, (await evolveScan(root, { now: NOW, top: 1 })).gaps[0].id);
  const verify = run(['evolve', 'verify', '--issue', parsed.gaps[0].id]);
  assert.equal(verify.status, 0, 'pending não é falha');
  assert.equal(JSON.parse(verify.stdout).verdict, 'pending');
  assert.notEqual(run(['evolve']).status, 0);
  const help = run(['evolve', '--help']).stdout;
  assert.match(help, /evolve verify --issue <id>/);
  assert.match(help, /cron "0 6 \* \* 1"/);
  assert.match(help, /não traz agendador/);
});
