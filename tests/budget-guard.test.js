import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetState, nextForCheck } from '../src/core/next.js';
import { recordCheck, issueState } from '../src/core/flow-state.js';
import { startFlow } from '../src/core/flow.js';
import { callSig, loopDetected, poolUsed, poolState, budgetProgress, POOL_FINDING } from '../src/core/budget-guard.js';
import { logOverride } from '../src/core/overrides.js';
import { normalizeCeremony, tierBudget } from '../src/core/ceremony.js';
import { flowProject } from './flow-fixture.js';

// Spec 008, F1-ORC: the budget binds on missing progress, loops and a spent
// attempts pool, not on a blind turn cap.

const over = { turns: 70, tokens: { input: 1, output: 1 } };
const budget = { turns: 60, warn_pct: 70 };
const passed = { status: 'passed', checks: [], projectCommandsRun: true };
const red = (stateId, failureClass) => ({ status: 'failed', stateId, checks: [{ name: 'test', status: 'failed', ...(failureClass ? { failureClass } : {}) }] });

test('CA-01: estouro sem progresso → enforce e só o passo de parada', () => {
  const state = budgetState(over, budget, 'standard');
  assert.equal(state.enforce, true);
  const steps = nextForCheck(passed, { tier: 'standard', issue: 'I-1', budget: state });
  assert.deepEqual(steps.map((step) => step.tool), [null]);
  assert.match(steps[0].why, /esgotado sem progresso verificável/);
});

test('CA-01: estouro com progresso → sem enforce; o agente segue atrás do passo de progresso', () => {
  const state = budgetState(over, budget, 'standard', true);
  assert.equal(state.enforce, false);
  const steps = nextForCheck(passed, { tier: 'standard', issue: 'I-1', budget: state });
  assert.deepEqual(steps.map((step) => step.tool), [null, 'nano_accept']);
  assert.match(steps[0].why, /com progresso verificável/);
  assert.equal(budgetProgress({ progressAt: '2026-11-28T10:00:01Z', budgetMark: '2026-11-28T10:00:00Z' }), true);
  assert.equal(budgetProgress({ progressAt: '2026-11-28T09:00:00Z', budgetMark: '2026-11-28T10:00:00Z' }), false);
  assert.equal(budgetProgress({}), false);
});

test('CA-01: check vermelho → verde marca progresso; verde de novo na mesma árvore não', async () => {
  const root = await flowProject({ git: false });
  await recordCheck(root, 'I-1', red('s1'));
  assert.equal((await issueState(root, 'I-1')).progressAt, undefined);
  await recordCheck(root, 'I-1', { status: 'passed', stateId: 's2', checks: [] });
  const first = (await issueState(root, 'I-1')).progressAt;
  assert.ok(first);
  await recordCheck(root, 'I-1', { status: 'passed', stateId: 's2', checks: [] });
  assert.equal((await issueState(root, 'I-1')).progressAt, first);
});

test('CA-01: voltar a uma árvore já verde, ou quebrar e consertar o mesmo arquivo, não é progresso', async () => {
  const root = await flowProject({ git: false });
  const green = (stateId) => recordCheck(root, 'I-1', { status: 'passed', stateId, checks: [] });
  await green('s1');
  await green('s2');
  const before = (await issueState(root, 'I-1')).progressAt;
  await green('s1');
  await recordCheck(root, 'I-1', red('s3'));
  await green('s2');
  assert.equal((await issueState(root, 'I-1')).progressAt, before);
});

test('CA-02: a mesma sequência 3x sem mudar o stateId é laço; com mudança no meio não é', () => {
  const a = { sig: 'a', state: 's' };
  const b = { sig: 'b', state: 's' };
  assert.deepEqual(loopDetected([a, a, a]), { period: 1, repeats: 3 });
  assert.deepEqual(loopDetected([a, b, a, b, a, b]), { period: 2, repeats: 3 });
  assert.equal(loopDetected([a, { sig: 'a', state: 't' }, a]), null);
  assert.equal(loopDetected([a, a]), null);
  assert.equal(loopDetected([{ sig: 'a' }, { sig: 'a' }, { sig: 'a' }]), null, 'sem stateId não prova laço');
  assert.equal(callSig('check', { issue: 'I', detail: 'full', base: 'x', junk: 1 }), callSig('check', { issue: 'I', skipProjectCommands: true }), 'flags e chaves extras não fogem do detector');
  const steps = nextForCheck(passed, { tier: 'standard', issue: 'I-1', loop: { period: 1, repeats: 3 } });
  assert.match(steps[0].why, /^laço: a mesma sequência de 1 chamada/);
  assert.equal(steps[1].tool, 'nano_accept', 'os demais passos ficam atrás do de parada');
});

test('CA-02: três starts idênticos na mesma árvore → o terceiro next abre com o laço', async () => {
  const root = await flowProject();
  const runs = [];
  for (let i = 0; i < 3; i += 1) runs.push(await startFlow(root, { issueId: 'ISSUE-1' }));
  assert.doesNotMatch(runs[1].next[0].why, /laço/);
  assert.match(runs[2].next[0].why, /laço/);
});

test('CA-03: pool conta árvores reprovadas; start não zera; só o override humano zera', async () => {
  const root = await flowProject();
  for (const state of ['s1', 's2', 's2', 's3', 's4']) await recordCheck(root, 'ISSUE-1', red(state));
  const { failedTrees } = await issueState(root, 'ISSUE-1');
  assert.equal(poolUsed(failedTrees), 4, 'a mesma árvore reprovada duas vezes conta uma');
  assert.equal(await poolState(root, 'ISSUE-1', failedTrees, 4), null);
  await startFlow(root, { issueId: 'ISSUE-1' });
  const after = (await issueState(root, 'ISSUE-1')).failedTrees;
  assert.deepEqual(await poolState(root, 'ISSUE-1', after, 3), { used: 4, limit: 3, exhausted: true });
  const steps = nextForCheck(red('s5'), { issue: 'ISSUE-1', pool: { used: 4, limit: 3, exhausted: true } });
  assert.deepEqual([steps[0].tool, /pool de tentativas esgotado/.test(steps[0].why)], [null, true]);
  await logOverride(root, 'humano libera mais tentativas', { issue: 'ISSUE-1', finding: POOL_FINDING });
  assert.equal(await poolState(root, 'ISSUE-1', after, 3), null);
  assert.equal(tierBudget(normalizeCeremony({}), 'standard').attempts_per_issue, 3);
  assert.equal(tierBudget(normalizeCeremony({ budget: { loop_repeats: 5 } }), 'trivial').loop_repeats, 5);
});

test('CA-04: falha infra não gasta tentativa nem conta para o laço; falha de código conta', async () => {
  const root = await flowProject({ git: false });
  for (let i = 0; i < 3; i += 1) await recordCheck(root, 'I-1', red('s1', 'infra'), { sig: 'x' });
  const infra = await issueState(root, 'I-1');
  assert.deepEqual([poolUsed(infra.failedTrees), infra.calls ?? []], [0, []]);
  for (let i = 0; i < 3; i += 1) await recordCheck(root, 'I-1', red('s1'), { sig: 'x' });
  const code = await issueState(root, 'I-1');
  assert.equal(poolUsed(code.failedTrees), 1);
  assert.deepEqual(loopDetected(code.calls), { period: 1, repeats: 3 });
});
