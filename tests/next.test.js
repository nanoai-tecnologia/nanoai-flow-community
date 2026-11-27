import test from 'node:test';
import assert from 'node:assert/strict';
import { nextForStart, nextForCheck, nextForAccept, nextForReceipt, budgetState, human, call } from '../src/core/next.js';
import { nextForDoctor } from '../src/core/next-doctor.js';

// CA-04: one test per row of the transition table, in trivial and standard.

const ready = { ready: true, issue: { id: 'I-1' }, gaps: [] };
const passed = (extra = {}) => ({ status: 'passed', projectCommandsRun: true, checks: [], ...extra });
const failed = (checks) => ({ status: 'failed', projectCommandsRun: true, checks });

function assertShape(steps) {
  assert.ok(steps.length <= 3, 'no máximo 3 passos');
  for (const step of steps) {
    assert.ok('tool' in step && 'args' in step && 'cli' in step && 'why' in step, JSON.stringify(step));
    assert.ok(step.why.length <= 120, `why longo: ${step.why}`);
    if (step.fix) assert.ok(step.fix.length >= 1 && step.fix.length <= 3);
  }
  return steps;
}

for (const tier of ['trivial', 'standard']) {
  test(`next[${tier}]: start pronta → nano_run_check da issue`, () => {
    const steps = assertShape(nextForStart(ready, { tier }));
    assert.equal(steps[0].tool, 'nano_run_check');
    assert.deepEqual(steps[0].args, { issue: 'I-1' });
    assert.equal(steps[0].cli, 'nanoctl check --issue I-1');
  });

  test(`next[${tier}]: start com blocker → humano com why do blocker`, () => {
    const steps = assertShape(nextForStart({ ready: false, issue: { id: 'I-1' }, gaps: [{ severity: 'blocker', message: 'Issue sem critério de aceite.' }] }, { tier }));
    assert.equal(steps.length, 1);
    assert.equal(steps[0].tool, null);
    assert.match(steps[0].why, /critério de aceite/);
  });

  test(`next[${tier}]: check vermelho → repetir check com fix do primeiro gate`, () => {
    const steps = assertShape(nextForCheck(failed([{ name: 'quality:no-debug-code', status: 'failed', fix: ['src/a.js:3: no_debug_code — remova.'] }]), { tier, issue: 'I-1' }));
    assert.equal(steps[0].tool, 'nano_run_check');
    assert.deepEqual(steps[0].fix, ['src/a.js:3: no_debug_code — remova.']);
    assert.match(steps[0].why, /quality:no-debug-code/);
  });

  test(`next[${tier}]: K-ésima falha seguida do mesmo gate → dica neutra de escalonamento`, () => {
    const ctx = { tier, issue: 'I-1', failures: { gate: 'commands:check', count: 3, escalateAfter: 3 } };
    const steps = assertShape(nextForCheck(failed([{ name: 'commands:check', status: 'failed', fix: ['x'] }]), ctx));
    assert.equal(steps[0].tool, null);
    assert.match(steps[0].why, /escalar para modelo de nível superior|modelo conselheiro/);
  });

  test(`next[${tier}]: orçamento estourado → parar e pedir humano`, () => {
    const budget = budgetState({ turns: 99, tokens: { input: 1, output: 1 } }, { turns: 10 });
    const steps = assertShape(nextForCheck(passed(), { tier, budget }));
    assert.deepEqual(steps.map((s) => s.tool), [null]);
    assert.match(steps[0].why, /orçamento/);
  });

  test(`next[${tier}]: cap de CI estourado → humano em vez de nova rodada (CA-28)`, () => {
    const steps = assertShape(nextForCheck(failed([{ name: 'commands:check', status: 'failed' }]), { tier, ciRounds: { count: 3, cap: 2 } }));
    assert.equal(steps[0].tool, null);
    assert.match(steps[0].why, /CI/);
  });

  test(`next[${tier}]: check rápido verde com policy de prova e sem prova → check completo (CA-24)`, () => {
    const steps = assertShape(nextForCheck(passed({ projectCommandsRun: false }), { tier, requireProof: true, proof: { proven: false }, issue: 'I-1' }));
    assert.equal(steps[0].tool, 'nano_run_check');
    assert.equal(steps[0].args.skipProjectCommands, false);
  });

  test(`next[${tier}]: check rápido vermelho só por falta de prova → check completo`, () => {
    const steps = assertShape(nextForCheck({ ...failed([{ name: 'verification:proof', status: 'failed' }]), projectCommandsRun: false }, { tier, requireProof: true }));
    assert.equal(steps[0].tool, 'nano_run_check');
    assert.equal(steps[0].args.skipProjectCommands, false);
  });

  test(`next[${tier}]: accept aprovado → nano_generate_receipt`, () => {
    const steps = assertShape(nextForAccept({ status: 'passed', gaps: [] }, { tier, issue: 'I-1' }));
    assert.equal(steps[0].tool, 'nano_generate_receipt');
    assert.deepEqual(steps[0].args, { issue: 'I-1' });
  });

  test(`next[${tier}]: receipt verde → [] (concluído)`, () => {
    assert.deepEqual(nextForReceipt({ status: 'passed', checks: [] }, { tier }), []);
  });
}

test('next[standard]: check verde (prova presente ou policy desligada) → nano_accept', () => {
  assert.equal(nextForCheck(passed(), { tier: 'standard', issue: 'I-1' })[0].tool, 'nano_accept');
  const proven = nextForCheck(passed({ projectCommandsRun: false }), { tier: 'standard', requireProof: true, proof: { proven: true } });
  assert.equal(proven[0].tool, 'nano_accept');
});

test('next[trivial]: check verde → nano_generate_receipt (sem accept)', () => {
  const steps = nextForCheck(passed(), { tier: 'trivial', issue: 'I-1' });
  assert.equal(steps[0].tool, 'nano_generate_receipt');
  const proofPending = nextForCheck(passed({ projectCommandsRun: false }), { tier: 'trivial', requireProof: true, proof: { proven: false } });
  assert.equal(proofPending[0].tool, 'nano_run_check', 'faixa não relaxa a prova (RF-20)');
});

test('next: accept com tier-underdeclared → nano_start na faixa mínima', () => {
  const gap = { kind: 'tier-underdeclared', severity: 'blocker', evidence: { declared: 'trivial', minimum: 'standard' } };
  const steps = nextForAccept({ status: 'failed', gaps: [gap] }, { issue: 'I-1' });
  assert.equal(steps[0].tool, 'nano_start');
  assert.deepEqual(steps[0].args, { issue: 'I-1', tier: 'standard' });
});

test('next: accept com oracle:tamper → o agente reverte e repete o check, sem pedir humano de cara', () => {
  const steps = nextForAccept({ status: 'failed', gaps: [{ kind: 'oracle:tamper', severity: 'blocker', message: 'x', fix: ['tests/a.test.js: teste apagado'] }] }, {});
  assert.equal(steps[0].tool, 'nano_run_check');
  assert.match(steps[0].why, /oracle:tamper: reverta/);
  assert.deepEqual(steps[0].fix, ['tests/a.test.js: teste apagado']);
});

test('next: oracle reprovando de novo e de novo no accept escala para humano', () => {
  const failures = { gate: 'oracle:snapshot', count: 3, escalateAfter: 3 };
  const steps = nextForAccept({ status: 'failed', gaps: [{ kind: 'oracle:snapshot', severity: 'blocker', message: 'x', fix: ['reverta tests/a.test.js'] }] }, { failures });
  assert.equal(steps[0].tool, null);
  assert.match(steps[0].why, /falhou 3x seguidas/);
});

test('next: accept com outro gap → repetir aceite com fix do gap', () => {
  const steps = nextForAccept({ status: 'failed', gaps: [{ kind: 'acceptance-unverified', severity: 'blocker', entityId: 'I-1', message: 'Critério sem evidência.' }] }, { issue: 'I-1' });
  assert.equal(steps[0].tool, 'nano_accept');
  assert.match(steps[0].fix[0], /acceptance-unverified/);
});

test('next: receipt vermelho → check com o fix do gate falho', () => {
  const steps = nextForReceipt({ status: 'failed', checks: [{ name: 'commands:check', status: 'failed', fix: ['f'] }] }, {});
  assert.equal(steps[0].tool, 'nano_run_check');
  assert.deepEqual(steps[0].fix, ['f']);
});

test('next: best_of_n > 1 no start sugere N candidatos e nano_rank_candidates (CA-32)', () => {
  const steps = nextForStart(ready, { tier: 'complex', bestOfN: 3 });
  assert.equal(steps[0].tool, 'nano_rank_candidates');
  assert.equal(steps[0].n, 3);
  assert.match(steps[0].why, /3 candidatos/);
  assert.equal(steps[1].tool, 'nano_run_check');
});

test('next: doctor ordena por severidade e inclui lacuna do oráculo (até 3)', () => {
  const doctor = { missing: [{ level: 3, stage: 'válido', item: 'ADRs' }, { level: 1, stage: 'válido', item: 'DoD do squad' }, { level: 2, stage: 'executável', item: 'CI configurado' }] };
  const steps = nextForDoctor(doctor, { missing: ['e2e smoke'] });
  assert.equal(steps.length, 3);
  assert.match(steps[0].why, /DoD do squad/);
  assert.ok(steps.some((step) => /oráculo fraco: e2e smoke/.test(step.why)));
  assert.match(steps[2].fix[0], /commands\.yml/);
});

test('next: doctor sem lacunas → []', () => {
  assert.deepEqual(nextForDoctor({ missing: [] }, { missing: [] }), []);
});

test('CA-06: next nunca sugere ação vetada por permissions.yml', () => {
  const permissions = { autonomy: { can_run_safe_tasks: false, can_write: false } };
  const fromStart = nextForStart(ready, { permissions });
  const fromAccept = nextForAccept({ status: 'passed', gaps: [] }, { permissions });
  for (const step of [...fromStart, ...fromAccept]) {
    assert.equal(step.tool, null, JSON.stringify(step));
    assert.match(step.why, /permissions\.yml/);
  }
  const doctor = nextForDoctor({ missing: [{ stage: 'comprovado', item: 'hooks instalados' }] }, {}, { permissions });
  assert.equal(doctor[0].tool, null);
});

test('CA-26: sem usage o orçamento não é avaliado', () => {
  assert.equal(budgetState(null, { turns: 1 }), null);
  assert.equal(budgetState({ turns: 1 }, null), null);
  assert.deepEqual(budgetState({ turns: 5, tokens: { input: 10, output: 10 } }, { turns: 10, tokens: 100 }), { exceeded: false });
  assert.equal(budgetState({ turns: 1, tokens: { input: 90, output: 20 } }, { tokens: 100 }).exceeded, true);
});

test('CA-27: dica de escalonamento sem nome de modelo nem de fornecedor', () => {
  const steps = nextForCheck(failed([{ name: 'g', status: 'failed' }]), { failures: { gate: 'g', count: 5, escalateAfter: 3 } });
  const vendors = /claude|anthropic|openai|gpt|gemini|google|llama|mistral|sonnet|opus|haiku|qwen|deepseek|copilot|cursor/i;
  assert.ok(!vendors.test(JSON.stringify(steps)), JSON.stringify(steps));
  const below = nextForCheck(failed([{ name: 'g', status: 'failed' }]), { failures: { gate: 'g', count: 2, escalateAfter: 3 } });
  assert.equal(below[0].tool, 'nano_run_check');
});

test('next: helpers human/call cortam why em 120 e descartam args indefinidos', () => {
  assert.equal(human('x'.repeat(300)).why.length, 120);
  assert.deepEqual(call('nano_accept', { issue: undefined }, 'ok').args, {});
});
