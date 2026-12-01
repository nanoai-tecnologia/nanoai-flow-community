import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkFlow } from '../src/core/flow.js';
import { receiptCheck } from '../src/core/checks.js';
import { nextForCheck } from '../src/core/next.js';
import { iterativeAffected } from '../src/core/affected-run.js';
import { git, CATALOG, project, commandOutput } from './affected-fixture.js';

// Spec 008 (cost wave): the agent's iterative check runs the affected subset by
// default; the proof check and accept stay on the full suite.

const traceFor = (id) => JSON.stringify({
  schemaVersion: '1.0', requirements: [{ id: 'R1', text: 'x' }], milestones: [{ id: 'M1', title: 'M', issueIds: [id] }],
  issues: [{ id, title: 'T', state: 'open', column: 'Doing', requirementIds: ['R1'], labels: ['tier:standard'], files: ['src/b.js'], acceptanceCriteria: [{ id: 'CA-1', text: 'c', checked: false, testCommandRef: 'test' }] }],
  workflow: { sequence: ['Backlog', 'Doing', 'Done'], doingStates: ['doing'] }
});

async function dirtyProject() {
  const dir = await project(CATALOG, { green: true });
  await writeFile(path.join(dir, '.nano/trace-input.json'), traceFor('E8'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'trace');
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n'); // reaches only tests/a.test.js
  return dir;
}

test('CA-01: check do agente com issue e base roda só os afetados por padrão', async () => {
  const dir = await dirtyProject();
  const result = await checkFlow(dir, { issue: 'E8', detail: 'full' });
  assert.equal(result.affected.mode, 'affected');
  assert.deepEqual(result.affected.tests, ['tests/a.test.js']);
  assert.match(commandOutput(result), /ran:tests\/a\.test\.js/);
});

test('CA-01: affected explícito vence; sem issue, com skip, CI round ou fresh-cache fica completo', async () => {
  const dir = await dirtyProject();
  assert.equal(await iterativeAffected(dir, { affected: false }, 'E8'), false);
  assert.equal(await iterativeAffected(dir, { affected: true }, 'E8'), true);
  assert.equal(await iterativeAffected(dir, {}, undefined), false);
  for (const flag of ['skipProjectCommands', 'ciRound', 'freshCache']) assert.equal(await iterativeAffected(dir, { [flag]: true }, 'E8'), false, flag);
  assert.equal(await iterativeAffected(dir, {}, 'E8'), true, 'padrão ligado');
  await writeFile(path.join(dir, '.nano/policies/quality.yml'), 'rules:\n  affected:\n    iterative_default: false\n');
  assert.equal(await iterativeAffected(dir, {}, 'E8'), false, 'regra desliga o padrão');
});

test('CA-03: depois de um afetado verde, o next manda rodar a suíte completa antes de aceitar', () => {
  const green = { status: 'passed', projectCommandsRun: true, affected: { mode: 'affected', tests: ['tests/a.test.js'] }, checks: [] };
  const [step] = nextForCheck(green, { issue: 'E8', tier: 'standard' });
  assert.deepEqual([step.tool, step.args.affected], ['nano_run_check', false]);
  assert.match(step.why, /suíte completa antes de aceitar/);
  const full = { status: 'passed', projectCommandsRun: true, affected: { mode: 'full' }, checks: [] };
  assert.equal(nextForCheck(full, { issue: 'E8', tier: 'standard' })[0].tool, 'nano_accept');
});

test('CA-02: full_on cai para completo; e o check explícito completo prova', async () => {
  const dir = await dirtyProject();
  await writeFile(path.join(dir, '.nano/project.yml'), `project:\n  name: afetados\nscm:\n  provider: local\n`); // config change forces full
  const result = await checkFlow(dir, { issue: 'E8', detail: 'full' });
  assert.equal(result.affected.mode, 'full');
  assert.match(commandOutput(result), /ran:all/);
  const proof = await receiptCheck(dir, { issue: 'E8' });
  assert.equal(proof.affected, undefined, 'receiptCheck roda completo, sem subconjunto');
});

test('CA-04: afetado verde não grava checkpoint de rollback (só a suíte completa vouche)', async () => {
  const { recordCheckpoint } = await import('../src/core/checkpoint.js');
  const dir = await dirtyProject();
  const affected = { status: 'passed', projectCommandsRun: true, stateId: 'sha256:x', affected: { mode: 'affected', tests: [] } };
  assert.equal(await recordCheckpoint(dir, 'E8', affected), null);
});
