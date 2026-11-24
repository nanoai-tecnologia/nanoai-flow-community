import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { checkFlow, startFlow, receiptFlow } from '../src/core/flow.js';
import { readFlowState, withEvents, MAX_EVENTS, recordHumanSteps, issueState } from '../src/core/flow-state.js';
import { autonomyOf } from '../src/core/autonomy.js';
import { readReceipts } from '../src/core/receipt-store.js';
import { flowProject } from './flow-fixture.js';

// Spec 007, A7 (RF-A7-2): receipt `autonomy` from the issue's event log in
// .nano/state/flow.json; absent without --issue.

const at = (seconds) => new Date(Date.UTC(2026, 10, 24, 10, 0, seconds)).toISOString();

test('CA-21: 2 passos humanos → humanSteps 2 e unattendedMaxS = maior trecho entre eles', () => {
  const entry = {
    checks: 3,
    events: [
      { at: at(0), type: 'start' },
      { at: at(100), type: 'check', ok: false, failed: ['commands:check'] },
      { at: at(100), type: 'human' },
      { at: at(400), type: 'check', ok: false, failed: ['commands:check', 'quality:coverage'], infra: ['quality:e2e-smoke'] },
      { at: at(500), type: 'human' },
      { at: at(900), type: 'check', ok: true }
    ]
  };
  assert.deepEqual(autonomyOf(entry, at(1000)), {
    humanSteps: 2, unattendedMaxS: 500, gateFailures: { 'commands:check': 2, 'quality:coverage': 1 }, checks: 3
  });
  assert.deepEqual(autonomyOf({}, at(0)), { humanSteps: 0, unattendedMaxS: 0, gateFailures: {}, checks: 0 });
});

test('CA-21 (fluxo): issue com 2 passos humanos registra humanSteps 2 no receipt, coerente com os eventos', async () => {
  const root = await flowProject({ ceremony: 'ci_rounds: 1\n' });
  await startFlow(root, { issueId: 'ISSUE-1' });
  const args = { issue: 'ISSUE-1', skipProjectCommands: true, ciRound: true };
  const runs = [];
  for (let i = 0; i < 3; i += 1) runs.push(await checkFlow(root, args));
  assert.deepEqual(runs.map((run) => run.next[0].tool === null), [false, true, true], 'cap de CI: 2ª e 3ª rodadas pedem humano');
  const { events } = (await readFlowState(root)).issues['ISSUE-1'];
  assert.deepEqual(events.map((event) => event.type), ['start', 'check', 'check', 'human', 'check', 'human']);
  // The receipt's own `next` (CI cap still blown) is a third human step, after the receipt.
  const { summary, next } = await receiptFlow(root, { issue: 'ISSUE-1', skipProjectCommands: true });
  assert.equal(next[0].tool, null);
  assert.equal(summary.autonomy.humanSteps, 2);
  assert.equal(summary.autonomy.checks, 3);
  const marks = [events[0], ...events.filter((event) => event.type === 'human')].map((event) => Date.parse(event.at));
  const gaps = marks.slice(1).map((mark, index) => mark - marks[index]);
  assert.ok(summary.autonomy.unattendedMaxS >= Math.round(Math.max(...gaps) / 1000), 'no mínimo o maior trecho entre eventos');
  assert.ok(summary.autonomy.unattendedMaxS <= Math.ceil((Date.now() - marks[0]) / 1000), 'nunca maior que a vida da issue');
  const line = (await readReceipts(root)).at(-1);
  assert.deepEqual(line.autonomy, summary.autonomy, 'mesma autonomy na linha do receipts.jsonl');
});

test('RF-A7-2: receipt sem --issue não traz autonomy; harness sempre presente', async () => {
  const root = await flowProject();
  const { summary } = await receiptFlow(root, { skipProjectCommands: true });
  assert.equal(summary.autonomy, undefined);
  assert.equal(summary.harness.tier, 'standard');
  assert.match(summary.harness.toolsHash, /^sha256:[0-9a-f]{64}$/);
});

test('RF-A7-2: log de eventos é limitado; o excedente vira contagem e autonomy marca partial', async () => {
  const many = Array.from({ length: MAX_EVENTS + 5 }, (_, i) => ({ at: at(i % 60), type: 'check', ok: true }));
  const entry = withEvents({}, many);
  assert.equal(entry.events.length, MAX_EVENTS);
  assert.equal(entry.eventsDropped, 5);
  assert.equal(autonomyOf({ ...entry, checks: MAX_EVENTS + 5 }, at(59)).partial, true);
  assert.equal(withEvents(entry, []), entry, 'sem eventos novos o estado fica igual');
  const root = await flowProject({ git: false });
  await recordHumanSteps(root, undefined, [{ tool: null }]);
  await recordHumanSteps(root, 'ISSUE-1', [{ tool: 'nano_run_check' }]);
  assert.equal(await readFile(path.join(root, '.nano', 'state', 'flow.json'), 'utf8').catch(() => null), null, 'nada a registrar: flow.json intocado');
  await recordHumanSteps(root, 'ISSUE-1', [{ tool: null }, { tool: null }]);
  assert.equal((await issueState(root, 'ISSUE-1')).events.length, 2);
});
