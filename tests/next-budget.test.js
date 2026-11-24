import test from 'node:test';
import assert from 'node:assert/strict';
import { nextForCheck, nextForStart, nextForReceipt, budgetState, WARN_PCT_DEFAULT } from '../src/core/next.js';
import { normalizeCeremony, tierBudget } from '../src/core/ceremony.js';
import { checkFlow } from '../src/core/flow.js';
import { budgetLine } from '../src/cli/flow-cli.js';
import { flowProject, put } from './flow-fixture.js';

// Spec 007, A6: warning above budget.warn_pct (default 70) of the tier budget,
// with a progress step before the others; overrun behavior unchanged.

const passed = { status: 'passed', projectCommandsRun: true, checks: [] };
const used = (tokens, turns = 1) => ({ turns, tokens: { input: tokens - 1000, output: 1000 } });
const budget = { tokens: 100000, turns: 60, warn_pct: 70 };

test('CA-19: em 71% do orçamento o next começa pelo passo de progresso com os números', () => {
  const state = budgetState(used(71000), budget, 'standard');
  assert.deepEqual(state, { exceeded: false, warning: { pct: 71, detail: 'tokens 71.000/100.000', tier: 'standard' } });
  const steps = nextForCheck(passed, { tier: 'standard', issue: 'I-1', budget: state });
  assert.equal(steps[0].tool, null);
  assert.equal(steps[0].why, '71% do orçamento da faixa standard (tokens 71.000/100.000); reporte progresso e decida continuar');
  assert.deepEqual(steps[0].fix, ['.nano/policies/ceremony.yml budget.warn_pct ajusta o limiar.']);
  assert.equal(steps[1].tool, 'nano_accept', 'os passos de sempre vêm depois');
});

test('CA-19: em 69% não há aviso nem passo de progresso', () => {
  const state = budgetState(used(69000), budget, 'standard');
  assert.deepEqual(state, { exceeded: false });
  const steps = nextForCheck(passed, { tier: 'standard', issue: 'I-1', budget: state });
  assert.equal(steps[0].tool, 'nano_accept');
});

test('CA-19: turnos também avisam; os dois acima do limiar aparecem juntos', () => {
  assert.deepEqual(budgetState({ turns: 43, tokens: { input: 0, output: 0 } }, budget).warning, { pct: 71, detail: 'turnos 43/60' });
  assert.deepEqual(budgetState({ turns: 54, tokens: { input: 70000, output: 5000 } }, budget).warning, { pct: 90, detail: 'tokens 75.000/100.000, turnos 54/60' });
});

test('CA-19: estouro continua parando o fluxo, sem passo de progresso', () => {
  const state = budgetState(used(120000), budget, 'standard');
  assert.equal(state.exceeded, true);
  const steps = nextForCheck(passed, { tier: 'standard', budget: state });
  assert.deepEqual(steps.map((step) => step.tool), [null]);
  assert.match(steps[0].why, /orçamento da faixa esgotado/);
});

test('RF-A6-1: warn_pct padrão 70 no código; faixa pode sobrescrever o valor global', () => {
  assert.equal(WARN_PCT_DEFAULT, 70);
  assert.equal(budgetState(used(70000), { tokens: 100000 }).warning.pct, 70, 'sem warn_pct vale 70');
  const ceremony = normalizeCeremony({ budget: { warn_pct: 50 }, tiers: { trivial: { budget: { warn_pct: 90 } } } });
  assert.equal(tierBudget(ceremony, 'standard').warn_pct, 50);
  assert.equal(tierBudget(ceremony, 'trivial').warn_pct, 90);
  assert.equal(tierBudget(normalizeCeremony({}), 'complex').warn_pct, 70);
});

test('RF-A6-2: passo de progresso não aparece quando não há mais nada a fazer', () => {
  const state = budgetState(used(80000), budget);
  assert.deepEqual(nextForReceipt({ status: 'passed' }, { budget: state }), []);
  assert.equal(nextForStart({ ready: true, issue: { id: 'I-1' } }, { budget: state })[0].tool, null);
});

test('CA-19 (fluxo e CLI): check com uso em 71% leva o aviso no payload e a linha ⚠ orçamento', async () => {
  const root = await flowProject({ git: false, ceremony: 'tiers:\n  standard:\n    budget:\n      tokens: 100000\n' });
  await put(root, '.nano/project.yml', 'name: x\nusage:\n  adapter: file\n');
  await put(root, '.nano/usage.json', JSON.stringify({ models: ['m'], turns: 3, tokens: { input: 70000, output: 1000 } }));
  const result = await checkFlow(root, { issue: 'ISSUE-1', skipProjectCommands: true });
  assert.deepEqual(result.budgetWarning, { pct: 71, detail: 'tokens 71.000/100.000', tier: 'standard' });
  assert.equal(result.next[0].tool, null);
  assert.match(result.next[0].why, /71%.*71\.000\/100\.000/);
  assert.equal(budgetLine(result.budgetWarning), '⚠ orçamento 71%: tokens 71.000/100.000 (faixa standard)');
  assert.equal(budgetLine(undefined), null);
});
