import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { runShell } from '../src/core/shell.js';
import { infraReason, classifyRun, classified, failedCommands } from '../src/core/failure-class.js';
import { queueTimeoutMessage } from '../src/core/heavy.js';
import { recordCheck, issueState } from '../src/core/flow-state.js';
import { nextForCheck } from '../src/core/next.js';
import { checkFlow, flowContext } from '../src/core/flow.js';
import { flowProject, put } from './flow-fixture.js';

// Spec 007, A7 (RF-A7-1): every failed command gets failureClass infra | code;
// infra failures do not count toward escalate_after.

const silentTimeout = { firstMs: 300, next: async () => 0 };
const gateOf = (result, name = 'check') => classified({ name: 'commands:check', status: 'failed', message: 'falharam: x', result }, result, name);

test('CA-20: timeout sem saída sai como infra (execução real)', async () => {
  const result = await runShell('node -e "setTimeout(() => {}, 20000)"', process.cwd(), silentTimeout);
  assert.equal(result.timedOut, true);
  assert.equal(infraReason(result), 'timeout sem saída');
  assert.deepEqual(classifyRun('test', result), { failureClass: 'infra', reason: 'timeout sem saída' });
});

test('CA-20: erro de spawn sai como infra (execução real, diretório inexistente)', async () => {
  const result = await runShell('node -v', path.join(tmpdir(), 'nano-nao-existe-007', 'x'), null);
  assert.equal(result.ok, false);
  assert.equal(infraReason(result), 'erro de spawn');
  assert.equal(classifyRun('test', result).failureClass, 'infra');
});

test('CA-20: falha de teste sai como code; timeout que imprimiu algo também', () => {
  const failingTest = { ok: false, code: 1, signal: null, timedOut: false, stdout: 'not ok 3 - soma\n# fail 1', stderr: '' };
  assert.equal(infraReason(failingTest), null);
  assert.equal(classifyRun('test', failingTest).failureClass, 'code');
  assert.equal(infraReason({ ...failingTest, timedOut: true, code: null }), null);
});

test('RF-A7-1: falta de espaço, rede e vaga do semáforo esgotada são infra', () => {
  const base = { ok: false, code: 1, signal: null, timedOut: false, stdout: '' };
  assert.equal(infraReason({ ...base, stderr: 'Error: ENOSPC: no space left on device, write' }), 'sem espaço em disco');
  assert.equal(infraReason({ ...base, stderr: 'npm ERR! code ECONNRESET' }), 'erro de rede');
  const expired = { command: 'x', ok: false, code: null, queuedMs: 600000, error: queueTimeoutMessage(600, []), slot: { waited: true, holders: 0 } };
  assert.equal(infraReason(expired), 'vaga do semáforo esgotada');
  assert.equal(infraReason({ ok: true }), null);
});

test('RF-A7-1: teste nomeado como falho no fim da saída é code mesmo com ECONNREFUSED', () => {
  const base = { ok: false, code: 1, signal: null, timedOut: false, stdout: '' };
  const network = 'Error: connect ECONNREFUSED 127.0.0.1:5432';
  const tails = [
    `${network}\n\nTestes que falharam (1):\n  ✖ grava pedido`,
    `${network}\nnot ok 7 - grava pedido`,
    `${network}\n--- FAIL: TestPedido (0.01s)`
  ];
  for (const stderr of tails) {
    assert.equal(infraReason({ ...base, stderr }), null, stderr);
    assert.equal(classifyRun('test', { ...base, stderr }).failureClass, 'code', stderr);
  }
  assert.equal(infraReason({ ...base, stderr: network }), 'erro de rede', 'sem teste nomeado continua infra');
  // Generic words are no runner marker: infra errors print them too.
  for (const word of ['✖ npm install (12ms)', 'FAILED to fetch registry', 'FAIL ENOTFOUND registry.npmjs.org']) {
    assert.equal(infraReason({ ...base, stderr: `${network}\n${word}` }), 'erro de rede', word);
  }
  assert.equal(infraReason({ ...base, stdout: 'not ok 1 - x', stderr: 'Error: ENOSPC: no space left on device' }), null);
});

test('RF-A7-1: comando composto é infra só quando todas as falhas são infra', () => {
  const infra = { name: 'coverage', ok: false, code: null, signal: null, timedOut: true, stdout: '', stderr: '' };
  const code = { name: 'lint', ok: false, code: 1, signal: null, timedOut: false, stdout: 'erro de lint', stderr: '' };
  const passed = { name: 'static', ok: true };
  assert.equal(classifyRun('check', { name: 'check', ok: false, results: [infra, passed] }).failureClass, 'infra');
  assert.equal(classifyRun('check', { name: 'check', ok: false, results: [infra, code] }).failureClass, 'code');
  const gate = gateOf({ name: 'check', ok: false, results: [infra, code] });
  assert.deepEqual(failedCommands({ checks: [gate] }), [
    { name: 'coverage', ok: false, failureClass: 'infra' },
    { name: 'lint', ok: false, failureClass: 'code' }
  ]);
});

test('RF-A7-1 (ui-contract): falha infra ganha prefixo [infra]; gate aprovado fica intacto', () => {
  const gate = gateOf({ ok: false, code: null, signal: null, timedOut: true, stdout: '', stderr: '' });
  assert.equal(gate.failureClass, 'infra');
  assert.equal(gate.message, '[infra] timeout sem saída: falharam: x');
  const passedGate = { name: 'commands:check', status: 'passed' };
  assert.equal(classified(passedGate, { ok: true }), passedGate);
  const thrown = classified({ name: 'commands:check', status: 'failed', message: 'Unknown command: check' }, { ok: false, error: 'Unknown command: check' });
  assert.equal(thrown.failureClass, 'code');
  assert.deepEqual(failedCommands({ checks: [thrown] }), [{ name: 'commands:check', ok: false, failureClass: 'code' }]);
});

test('CA-20: falhas infra seguidas não disparam escalonamento; falhas de código disparam', async () => {
  const root = await flowProject({ git: false, ceremony: 'escalate_after: 2\n' });
  const infraGate = gateOf({ ok: false, code: null, signal: null, timedOut: true, stdout: '', stderr: '' });
  const infraCheck = { status: 'failed', checks: [infraGate] };
  for (let i = 0; i < 3; i += 1) await recordCheck(root, 'ISSUE-1', infraCheck);
  assert.equal((await issueState(root, 'ISSUE-1')).streak, null);
  const ctx = await flowContext(root, 'ISSUE-1');
  assert.equal(ctx.failures, null);
  const steps = nextForCheck(infraCheck, ctx);
  assert.equal(steps[0].tool, 'nano_run_check');
  assert.match(steps[0].why, /^\[infra\] timeout sem saída/);
  const codeGate = gateOf({ ok: false, code: 1, signal: null, timedOut: false, stdout: 'not ok 1', stderr: '' });
  const codeCheck = { status: 'failed', checks: [codeGate] };
  for (let i = 0; i < 2; i += 1) await recordCheck(root, 'ISSUE-1', codeCheck);
  assert.deepEqual((await issueState(root, 'ISSUE-1')).streak, { gate: 'commands:check', count: 2 });
  assert.equal(nextForCheck(codeCheck, await flowContext(root, 'ISSUE-1'))[0].tool, null, 'código escala');
  await recordCheck(root, 'ISSUE-1', infraCheck);
  assert.deepEqual((await issueState(root, 'ISSUE-1')).streak, { gate: 'commands:check', count: 2 }, 'infra não soma nem zera a sequência');
});

test('CA-20 (fluxo): check real com timeout sem saída marca infra e não escala', async () => {
  const root = await flowProject({ git: false, ceremony: 'escalate_after: 1\n' });
  await put(root, '.nano/project.yml', 'name: x\nresources:\n  timeout_stretch_max: 1\n');
  await put(root, '.nano/commands.yml', 'commands:\n  check:\n    command: node -e "setTimeout(() => {}, 20000)"\n    safe: true\n    timeout_seconds: 1\n');
  const result = await checkFlow(root, { issue: 'ISSUE-1' });
  const gate = result.failed.find((item) => item.name === 'commands:check');
  assert.equal(gate.failureClass, 'infra');
  assert.match(gate.message, /^\[infra\] timeout sem saída/);
  assert.equal(result.next[0].tool, 'nano_run_check', 'escalate_after 1 não dispara em falha infra');
});
