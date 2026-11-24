import test from 'node:test';
import assert from 'node:assert/strict';
import { nextForStart, nextForCheck, nextForAccept, nextForReceipt, budgetState } from '../src/core/next.js';
import { nextForDoctor } from '../src/core/next-doctor.js';
import { normalizeCeremony, CEREMONY_TEMPLATE } from '../src/core/ceremony.js';
import { HINTS, MODEL_HINT_DEFAULTS, normalizeModelHints, phaseOf, hintFor } from '../src/core/model-hint.js';
import { parseYaml } from '../src/core/yaml.js';

// Spec 007, B8 (RF-B8-4..RF-B8-6): provider-neutral model hint per phase.

const ready = { ready: true, issue: { id: 'I-1' }, gaps: [] };
const passed = { status: 'passed', projectCommandsRun: true, checks: [] };
const red = (fix) => ({ status: 'failed', projectCommandsRun: true, checks: [{ name: 'quality:x', status: 'failed', ...(fix ? { fix } : {}) }] });
const hint = (steps) => steps[0].model_hint;

function everyStep() {
  const budget = budgetState({ turns: 8, tokens: { input: 1, output: 1 } }, { turns: 10 }, 'standard');
  return [
    ...nextForStart(ready, { tier: 'standard' }),
    ...nextForStart(ready, { tier: 'complex', bestOfN: 3 }),
    ...nextForStart({ ready: false, gaps: [] }, {}),
    ...nextForCheck(passed, { tier: 'standard', budget }),
    ...nextForCheck(passed, { tier: 'trivial' }),
    ...nextForCheck(red(['src/a.js:3: remova']), {}),
    ...nextForCheck(red(), { failures: { gate: 'quality:x', count: 5, escalateAfter: 3 } }),
    ...nextForAccept({ status: 'passed', gaps: [] }, {}),
    ...nextForAccept({ status: 'failed', gaps: [{ kind: 'tier-underdeclared', evidence: { declared: 'trivial', minimum: 'standard' } }] }, {}),
    ...nextForAccept({ status: 'failed', gaps: [{ kind: 'oracle:tamper' }] }, {}),
    ...nextForReceipt({ status: 'failed', checks: [{ name: 'g', status: 'failed' }] }, {}),
    ...nextForDoctor({ missing: [{ level: 1, stage: 'válido', item: 'DoD do squad' }] }, { missing: ['e2e'] })
  ];
}

test('CA-B8-4: todo passo do next traz model_hint capable|efficient', () => {
  const steps = everyStep();
  assert.ok(steps.length >= 14);
  for (const step of steps) assert.ok(HINTS.includes(step.model_hint), JSON.stringify(step));
});

test('CA-B8-4: spec/plano/diagnóstico/ambiguidade/falha repetida → capable; reparo, rotina, quadro e receipt → efficient', () => {
  assert.equal(hint(nextForStart(ready, { tier: 'complex' })), 'capable', 'faixa complex: plano');
  assert.equal(hint(nextForStart(ready, { tier: 'standard' })), 'efficient', 'implementação mecânica');
  assert.equal(hint(nextForStart({ ready: false, gaps: [] }, {})), 'capable', 'DoR: ambiguidade');
  assert.equal(hint(nextForCheck(red(), {})), 'capable', 'falha sem local: diagnóstico');
  assert.equal(hint(nextForCheck(red(['src/a.js:3: remova']), {})), 'efficient', 'falha com arquivo:linha: correção mecânica');
  assert.equal(hint(nextForCheck(red(['src/a.js:3: remova']), { failures: { gate: 'quality:x', count: 2, escalateAfter: 3 } })), 'capable', 'segunda falha seguida');
  assert.equal(hint(nextForCheck(red(), { failures: { gate: 'quality:x', count: 3, escalateAfter: 3 } })), 'capable', 'escalonamento');
  assert.equal(hint(nextForCheck(passed, { tier: 'standard' })), 'efficient', 'aceite de rotina');
  assert.equal(hint(nextForCheck(passed, { tier: 'trivial' })), 'efficient', 'receipt');
  const infra = { status: 'failed', projectCommandsRun: true, checks: [{ name: 'commands:check', status: 'failed', failureClass: 'infra' }] };
  assert.equal(hint(nextForCheck(infra, {})), 'efficient', 'repetir por infra');
  assert.equal(hint(nextForAccept({ status: 'failed', gaps: [{ kind: 'tier-underdeclared', evidence: {} }] }, {})), 'capable', 'replanejar a faixa');
  assert.equal(hint(nextForAccept({ status: 'passed', gaps: [] }, {})), 'efficient');
  assert.equal(hint(nextForReceipt({ status: 'failed', checks: [] }, {})), 'capable');
  const budget = budgetState({ turns: 8, tokens: { input: 1, output: 1 } }, { turns: 10 });
  assert.equal(hint(nextForCheck(passed, { tier: 'standard', budget })), 'efficient', 'reportar progresso é quadro');
});

test('CA-B8-5: model_hints na cerimônia muda a dica; valor com nome de modelo é ignorado', () => {
  const ceremony = normalizeCeremony({ model_hints: { implement: 'capable', rerun: 'gpt-5', plan: 'efficient', unknown: 'capable' } });
  assert.equal(ceremony.model_hints.implement, 'capable');
  assert.equal(ceremony.model_hints.rerun, 'efficient', 'valor fora de capable|efficient volta ao padrão');
  assert.equal(ceremony.model_hints.unknown, undefined);
  assert.equal(hint(nextForStart(ready, { tier: 'standard', ceremony })), 'capable');
  assert.equal(hint(nextForStart(ready, { tier: 'complex', ceremony })), 'efficient');
  assert.deepEqual(normalizeModelHints('capable'), MODEL_HINT_DEFAULTS);
  assert.deepEqual(parseYaml(CEREMONY_TEMPLATE).model_hints, MODEL_HINT_DEFAULTS, 'modelo do ceremony.yml traz o mapeamento padrão');
  assert.equal(hintFor({ tool: 'x', phase: 'inexistente' }, {}), 'efficient');
  assert.equal(phaseOf({ tool: 'nano_install_hooks' }), 'implement');
});

test('CA-B8-5: nenhum next contém nome de fornecedor ou de modelo', () => {
  const vendors = /claude|anthropic|openai|gpt|gemini|google|llama|mistral|sonnet|opus|haiku|qwen|deepseek|copilot|cursor/i;
  const text = JSON.stringify(everyStep());
  assert.ok(!vendors.test(text), text);
});
