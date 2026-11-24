import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { evolveScan } from '../src/core/evolution.js';
import { failureClusters, readSignals, evolutionConfig } from '../src/core/evolution-signals.js';
import { gapScope, buildProposal, proposalId, protectedClass, isEvolutionIssue, evolutionGaps, predictionProblems, windowDays } from '../src/core/evolution-proposals.js';
import { loadTraceInput } from '../src/core/trace-input.js';
import { start } from '../src/core/start.js';
import { NOW, DAY, ago, project, receipt, writeReceipts, writeRuns, readJsonl, failureProject, MATRIX } from './evolution-fixture.js';

// Spec 007 wave C, C1 (wave-c/C1-auto-evolucao.md): scan, proposals and DoR.
// Verification, fitness and the CLI live in evolution-verify.test.js.


test('CA-C1-1/CA-C1-2: falhas agrupadas por assinatura, sem dupla contagem nem infra; score = frequência × custo × tendência', async () => {
  const { root, sig } = await failureProject();
  const config = await evolutionConfig(root);
  const clusters = failureClusters(await readSignals(root, config), { root, now: NOW, config });
  const main = clusters.find((gap) => gap.evidence.signature === sig);
  assert.equal(main.evidence.count, 2, 'log e receipt do mesmo estado contam uma vez');
  assert.deepEqual(main.evidence.issues, ['I-1', 'I-2']);
  assert.deepEqual(main.evidence.receipts, ['r1', 'r2']);
  assert.equal(main.evidence.runs.length, 2);
  assert.deepEqual(main.rank, { frequency: 2, cost: 4, trend: 3, score: 24 });
  assert.ok(main.reproduced);
  assert.ok(!clusters.some((gap) => gap.evidence.issues.includes('I-3')), 'falha de infra fica fora');
  const single = clusters.find((gap) => gap.gate === 'quality:coverage');
  assert.equal(single.reproduced, false, 'visto em um estado só: não reproduzido');
  const scan = await evolveScan(root, { now: NOW });
  assert.equal(scan.gaps[0].kind, 'failure');
  assert.ok(!scan.gaps.some((gap) => gap.title.includes('quality:coverage')), 'grupo não reproduzido não vira gap');
});

test('CA-C1-3: auto-inspeção acha gate nunca exercitado, comando nunca rodado, spec sem receipt e alavanca sem medição', async () => {
  const root = await project({ commands: 'commands:\n  check:\n    command: x\n  lint:\n    command: y\n', specs: ['001-login', '002-busca'] });
  const passing = Array.from({ length: 10 }, (_, i) => receipt(`p${i}`, { issue: i ? `I-${i}` : 'WI-1-spec-002-busca', status: 'passed', createdAt: ago(i), checks: [{ name: 'static', status: 'passed' }] }));
  await writeReceipts(root, passing);
  await writeRuns(root, [{ at: ago(1), command: 'check', ms: 100, code: 0 }]);
  const scan = await evolveScan(root, { now: NOW, top: 10 });
  const byKind = Object.fromEntries(scan.gaps.map((gap) => [gap.kind, gap]));
  const items = async (kind) => JSON.parse(await readFile(path.join(root, byKind[kind].proposal), 'utf8')).issues[0].evidence.items;
  assert.deepEqual(await items('gate-never-exercised'), ['static']);
  assert.deepEqual(await items('command-never-run'), ['lint']);
  assert.deepEqual(await items('spec-without-receipt'), ['001-login']);
  assert.ok((await items('lever-unmeasured')).some((item) => /usage\.adapter/.test(item)));
  assert.equal(scan.gaps.filter((gap) => gap.kind === 'command-never-run').length, 1, 'um gap por tipo');
});

test('CA-C1-4: perda no matrix.json vira gap eval-regression; digest respeita o limite e diz quantos ficaram de fora', async () => {
  const { root } = await failureProject({ projectYml: 'evolution:\n  top: 2\n  eval_results: results/matrix.json\n', specs: ['001-x'] });
  await mkdir(path.join(root, 'results'), { recursive: true });
  await writeFile(path.join(root, 'results', 'matrix.json'), JSON.stringify(MATRIX));
  const scan = await evolveScan(root, { now: NOW });
  assert.equal(scan.top, 2);
  assert.equal(scan.gaps.length, 2);
  assert.equal(scan.gaps[0].kind, 'eval-regression');
  assert.deepEqual(scan.gaps[0].prediction, { metric: 'pass', direction: 'up', delta: 0.4, window: 14, task: 'T1', candidate: 'v2' });
  assert.ok(scan.total > 2);
  const digest = await readFile(path.join(root, '.nano', 'evolution', 'digest.md'), 'utf8');
  assert.match(digest, /## Gaps \(2 de \d+; limite 2 por ciclo\)/);
  assert.match(digest, /ficaram fora do limite/);
  assert.match(digest, /## Agendamento[\s\S]*cron/);
  assert.equal((digest.match(/^### /gm) ?? []).length, 2);
});

test('CA-C1-5/CA-C1-10: proposta no formato do trace-input com evidência e predição; id estável; nada no board; variants só acrescenta', async () => {
  const { root } = await failureProject();
  const first = await evolveScan(root, { now: NOW });
  const failure = first.gaps.find((gap) => gap.kind === 'failure');
  const input = await loadTraceInput(root, { inputPath: failure.proposal });
  const issue = input.issues[0];
  assert.equal(issue.id, failure.id);
  assert.ok(issue.labels.includes('evolution') && issue.labels.includes('type:evolution') && issue.labels.includes('scope:harness'));
  assert.deepEqual(issue.evidence.receipts, ['r1', 'r2']);
  assert.equal(issue.evidence.count, 2);
  assert.deepEqual(predictionProblems(issue.prediction), []);
  assert.equal(issue.prediction.metric, `signature_rate:${issue.id}`);
  assert.equal(existsSync(path.join(root, '.nano', 'trace-input.json')), false, 'proposta nunca vai para o board');
  const second = await evolveScan(root, { now: NOW + DAY });
  assert.deepEqual(second.gaps.map((gap) => gap.id), first.gaps.map((gap) => gap.id));
  assert.equal(second.recorded, 0);
  const variants = await readJsonl(path.join(root, '.nano', 'evolution', 'variants.jsonl'));
  assert.equal(variants.length, first.gaps.length, 'proposta registrada uma vez');
  assert.ok(variants.every((line) => line.event === 'proposed' && line.parent.engine && 'commit' in line.parent && line.prediction));
});

test('CA-C1-6: gate, catálogo e plano de controle nascem policy/human-only; falha de código é harness', () => {
  assert.deepEqual(gapScope({ kind: 'command-never-run' }).humanOnly, true);
  assert.equal(gapScope({ kind: 'failure', gate: 'oracle:tamper' }).scope, 'policy');
  assert.equal(gapScope({ kind: 'failure', gate: 'commands:check', files: ['.nano/policies/quality.yml'] }).humanOnly, true);
  assert.deepEqual(gapScope({ kind: 'failure', gate: 'commands:check', files: ['src/soma.js'] }), { scope: 'harness', humanOnly: false });
  const proposal = buildProposal({ key: 'self:gate-never-exercised', kind: 'gate-never-exercised', title: 't', evidence: { count: 1 }, prediction: { metric: 'gate-never-exercised', direction: 'down', delta: 0.5, window: 14 } }, ago(0));
  assert.ok(proposal.issues[0].labels.includes('human-only'));
  assert.equal(proposal.issues[0].id, proposalId('self:gate-never-exercised'));
  assert.equal(protectedClass('src/core/evolution-stats.js'), 'evolution_fitness');
  assert.equal(protectedClass('.nano/evolution/variants.jsonl'), 'eval_suite');
  assert.equal(protectedClass('src/app.js'), null);
});

const evoIssue = (extra = {}) => ({
  id: 'EVO-1', title: 'Reduzir a falha de soma em commands:check', state: 'open', column: 'Todo', milestone: 'M1', labels: ['evolution'], requirementIds: ['R1'], files: ['src/soma.js'],
  acceptanceCriteria: [{ id: 'CA-1', text: 'signature_rate cai 50% em 14 dias', testCommandRef: 'check' }], ...extra
});
const evoInput = (issue) => ({ requirements: [{ id: 'R1', text: 'evolução' }], milestones: [{ id: 'M1', title: 'M1' }], issues: [issue] });

test('CA-C1-7: start recusa issue de evolução sem evidência ou predição, também na faixa trivial', async () => {
  const root = await project();
  const kinds = (report) => report.gaps.map((gap) => gap.kind);
  const bare = await start(root, { input: evoInput(evoIssue()), issueId: 'EVO-1', write: false });
  assert.equal(bare.ready, false);
  assert.ok(kinds(bare).includes('evolution-evidence') && kinds(bare).includes('evolution-prediction'));
  const trivial = await start(root, { input: evoInput(evoIssue({ labels: ['type:evolution'] })), issueId: 'EVO-1', write: false, tier: 'trivial' });
  assert.equal(trivial.ready, false);
  const halfway = await start(root, { input: evoInput(evoIssue({ evidence: { count: 2, receipts: ['r1'] }, prediction: { metric: 'pass_rate', direction: 'sideways', delta: 0.1, window: '7d' } })), issueId: 'EVO-1', write: false });
  assert.deepEqual(kinds(halfway).filter((kind) => kind.startsWith('evolution')), ['evolution-prediction']);
  const ready = await start(root, { input: evoInput(evoIssue({ evidence: { count: 2, receipts: ['r1'] }, prediction: { metric: 'pass_rate', direction: 'up', delta: 0.1, window: '7d' } })), issueId: 'EVO-1', write: false });
  assert.ok(!kinds(ready).some((kind) => kind.startsWith('evolution')));
  assert.equal(ready.ready, true);
  assert.equal(isEvolutionIssue({ type: 'evolution' }), true);
  assert.deepEqual(evolutionGaps({ id: 'X', labels: ['feat'] }), []);
  assert.equal(windowDays({ days: 3 }), 3);
  assert.ok(Number.isNaN(windowDays('semana')));
});

// Windows around t0 = the issue's passed receipt (8 days ago, window 7 days).
