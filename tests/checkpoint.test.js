import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { checkFlow, acceptFlow, receiptFlow } from '../src/core/flow.js';
import { issueState } from '../src/core/flow-state.js';
import { treeState } from '../src/core/tree-state.js';
import { checkpointRef, rollbackStep, rollbackCommands, withRollback, recordCheckpoint } from '../src/core/checkpoint.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// Spec 007, B5: verified checkpoint with rollback (CA-B5-1..CA-B5-4).

const ISSUE = 'ISSUE-1';
const REF = 'refs/nano/checkpoints/ISSUE-1';
// Red when src/app.js says 43: the check follows the tree content.
const CATALOG = 'commands:\n  check:\n    command: node -e "process.exit(require(\'fs\').readFileSync(\'src/app.js\', \'utf8\').includes(\'43\') ? 1 : 0)"\n    safe: true\n';
const gitOut = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

async function checkpointProject() {
  const root = await flowProject();
  await put(root, '.nano/commands.yml', CATALOG);
  await put(root, '.nano/project.yml', 'name: x\nresources:\n  cache_verify_rate: 0\n');
  await put(root, '.gitignore', '.nano/receipts/\n.nano/state/\n.nano/cache/\nTRACE.*\nACCEPTANCE.*\nSTART.*\n');
  commitAll(root, 'catálogo dependente do conteúdo');
  // Restored bytes must be the checkpoint's, not an end-of-line conversion of them.
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: root });
  return root;
}

test('CA-B5-1: check verde grava a ref do checkpoint com a árvore verificada sem tocar índice, branch nem status', async () => {
  const root = await checkpointProject();
  await put(root, 'src/novo.js', 'export const novo = 1;\n');
  const head = gitOut(root, 'rev-parse', 'HEAD');
  const status = gitOut(root, 'status', '--porcelain');
  const result = await checkFlow(root, { issue: ISSUE });
  assert.equal(result.status, 'passed');
  const { checkpoint } = await issueState(root, ISSUE);
  assert.equal(checkpoint.ref, REF);
  assert.equal(checkpoint.stateId, (await treeState(root)).stateId);
  assert.equal(gitOut(root, 'rev-parse', REF), checkpoint.commit);
  const files = gitOut(root, 'ls-tree', '-r', '--name-only', REF).split('\n');
  assert.ok(files.includes('src/novo.js'), 'não rastreado entra no checkpoint');
  assert.equal(files.some((file) => file.startsWith('.nano/state')), false, 'contabilidade do engine fica de fora');
  assert.equal(gitOut(root, 'rev-parse', 'HEAD'), head, 'branch intacta');
  assert.equal(gitOut(root, 'status', '--porcelain'), status, 'status intacto');
  assert.equal(gitOut(root, 'diff', '--cached', '--name-only'), '', 'índice intacto');
});

test('CA-B5-2: check vermelho depois do verde oferece rollback opcional, depois do passo principal, sem contar ida ao humano', async () => {
  const root = await checkpointProject();
  await checkFlow(root, { issue: ISSUE });
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  const red = await checkFlow(root, { issue: ISSUE });
  assert.equal(red.status, 'failed');
  assert.equal(red.next[0].tool, 'nano_run_check', 'consertar para frente continua o padrão');
  const step = red.next.find((item) => item.optional);
  assert.equal(step.tool, null);
  assert.ok(red.next.indexOf(step) > 0);
  assert.ok(step.fix.includes(`restaure: git restore --source=${REF} --worktree -- .`));
  assert.ok(step.fix.includes(`inspecione: git diff ${REF}`));
  const events = (await issueState(root, ISSUE)).events.filter((event) => event.type === 'human');
  assert.equal(events.length, 0, 'oferta opcional não é ida ao humano');
  const fresh = await checkpointProject();
  await put(fresh, 'src/app.js', 'export const answer = 43;\n');
  assert.equal((await checkFlow(fresh, { issue: ISSUE })).next.some((item) => item.optional), false, 'sem checkpoint, sem rollback');
});

test('CA-B5-2: falha só de infra, mesmo estado ou check verde não oferecem rollback', () => {
  const checkpoint = { ref: REF, stateId: 'sha256:a', at: '2026-11-24T00:00:00.000Z' };
  const failed = (failureClass) => ({ status: 'failed', stateId: 'sha256:b', checks: [{ name: 'commands:check', status: 'failed', ...(failureClass ? { failureClass } : {}) }] });
  assert.equal(rollbackStep(ISSUE, checkpoint, failed('infra')), null);
  assert.equal(rollbackStep(ISSUE, checkpoint, { ...failed(), stateId: 'sha256:a' }), null);
  assert.equal(rollbackStep(ISSUE, checkpoint, { status: 'passed', stateId: 'sha256:b' }), null);
  assert.equal(rollbackStep(undefined, checkpoint, failed()), null);
  assert.equal(rollbackStep(ISSUE, checkpoint, failed('code')).optional, true);
  const three = [{ tool: 'a' }, { tool: 'b' }, { tool: 'c' }];
  assert.equal(withRollback(three, { tool: null }), three, 'no máximo 3 passos');
  assert.deepEqual(rollbackCommands(checkpoint).restore, `git restore --source=${REF} --worktree -- .`);
  assert.equal(checkpointRef('E7 B5/x..y.lock'), 'refs/nano/checkpoints/E7-B5-x.y');
});

test('CA-B5-3: receipt da issue grava o checkpoint', async () => {
  const root = await checkpointProject();
  const receipt = await receiptFlow(root, { issue: ISSUE });
  assert.equal(receipt.summary.status, 'passed');
  assert.equal(receipt.summary.checkpoint.ref, REF);
  assert.equal(receipt.summary.checkpoint.stateId, receipt.summary.stateId);
  assert.equal(await recordCheckpoint(root, ISSUE, { status: 'passed', projectCommandsRun: true, stateId: 'sha256:outra' }), null, 'árvore que o check não viu não vira checkpoint');
});

test('CA-B5-4: depois do rollback o accept exige check; o check seguinte acerta o cache e libera o aceite', async () => {
  const root = await checkpointProject();
  await checkFlow(root, { issue: ISSUE });
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  await checkFlow(root, { issue: ISSUE });
  execFileSync('git', ['restore', `--source=${REF}`, '--worktree', '--', '.'], { cwd: root });
  const stale = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.ok(stale.gaps.some((gap) => gap.kind === 'verification:state'), 'checkpoint não é prova do estado atual');
  const again = await checkFlow(root, { issue: ISSUE, detail: 'full' });
  assert.equal(again.status, 'passed');
  assert.equal(again.cached?.[0].command, 'check', 'conteúdo do checkpoint: resultado do cache');
  const accepted = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(accepted.gaps.some((gap) => gap.kind === 'verification:state'), false);
});
