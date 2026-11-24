import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { decomposeDag } from '../src/core/dag-plan.js';
import { subtaskScope } from '../src/core/dag-scope.js';
import { integrateSubtasks } from '../src/core/dag-integrate.js';
import { runGates } from '../src/core/gates.js';
import { tempDir, put, git, project, gitInit, finishSubtask, recorder } from './dag-fixture.js';

// Spec 007, C2: verified integration in a real git repository and the scope
// of a subtask in its worktree (CA-C2-6..CA-C2-9). The check is a recorder:
// what is under test is the merge order, the stops and the untouched checkout.

test('CA-C2-6/CA-C2-8: integração em ordem topológica, check após cada merge, checkout do usuário intocado, pendência e retomada', async () => {
  const root = await project();
  gitInit(root);
  const remote = await tempDir();
  git(remote, 'init', '-q', '--bare');
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'push', '-q', 'origin', 'main');
  const { plan } = await decomposeDag(root, 'P', { width: 2 });
  const head = git(root, 'rev-parse', 'HEAD');
  await finishSubtask(root, plan, 'A', 'src/a.js', 'export const a = 10;\n');
  const first = recorder();
  const partial = await integrateSubtasks(root, { issue: 'P' }, first.check);
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.integrated.map((entry) => entry.id), ['A']);
  assert.deepEqual(partial.pending.map((entry) => entry.id), ['C', 'B']);
  assert.match(partial.pending[0].reason, /não existe/);
  assert.deepEqual(partial.next.map((step) => step.args.id), ['C', 'B']);
  await finishSubtask(root, plan, 'C', 'src/c.js', 'export const c = 30;\n');
  await finishSubtask(root, plan, 'B', 'src/b.js', "import { a } from './a.js';\nexport const b = a + 2;\n");
  const second = recorder();
  const done = await integrateSubtasks(root, { issue: 'P' }, second.check);
  assert.equal(done.status, 'passed');
  assert.equal(done.resumed, true);
  assert.deepEqual(done.integrated.map((entry) => [entry.id, Boolean(entry.already)]), [['A', true], ['C', false], ['B', false]]);
  assert.deepEqual(second.calls.map((call) => Boolean(call.affected)), [true, true, false]);
  assert.ok(second.calls.every((call) => path.resolve(call.dir) === path.resolve(root, done.worktree)));
  assert.equal(done.next[0].tool, null);
  assert.match(done.next[0].why, /integração verde em feat\/p-integration/);
  assert.deepEqual(git(root, 'log', '--merges', '--format=%s', done.branch).split('\n'), ['nano: integra B', 'nano: integra C', 'nano: integra A']);
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.deepEqual(git(remote, 'for-each-ref', '--format=%(refname)').split('\n'), ['refs/heads/main']);
});

test('CA-C2-7: check vermelho após um merge e conflito de merge param, nomeiam a subtarefa e voltam ao último ponto verde', async () => {
  const root = await project();
  gitInit(root);
  const { plan } = await decomposeDag(root, 'P', { width: 1 });
  await finishSubtask(root, plan, 'A', 'src/a.js', 'export const a = 10;\n');
  await finishSubtask(root, plan, 'C', 'src/a.js', 'export const a = 99;\n');
  const conflict = await integrateSubtasks(root, { issue: 'P' }, recorder().check);
  assert.equal(conflict.status, 'failed');
  assert.deepEqual({ subtask: conflict.failed.subtask, stage: conflict.failed.stage, files: conflict.failed.files }, { subtask: 'C', stage: 'merge', files: ['src/a.js'] });
  const integration = path.join(root, conflict.worktree);
  assert.equal(git(integration, 'status', '--porcelain'), '');
  assert.equal(git(integration, 'log', '-1', '--format=%s'), 'nano: integra A');
  const rootRed = await project();
  gitInit(rootRed);
  const planRed = (await decomposeDag(rootRed, 'P', { width: 1 })).plan;
  await finishSubtask(rootRed, planRed, 'A', 'src/a.js', 'export const a = 10;\n');
  await finishSubtask(rootRed, planRed, 'B', 'src/b.js', "import { a } from './a.js';\nexport const b = 'BUG';\n");
  const verdict = async (dir, options) => !(options.affected && (await readFile(path.join(dir, 'src/b.js'), 'utf8')).includes('BUG'));
  const failed = await integrateSubtasks(rootRed, { issue: 'P' }, recorder(verdict).check);
  assert.deepEqual({ subtask: failed.failed.subtask, stage: failed.failed.stage, files: failed.failed.files, gates: failed.failed.gates }, { subtask: 'B', stage: 'affected', files: ['src/b.js'], gates: ['commands:check'] });
  assert.equal(git(path.join(rootRed, failed.worktree), 'rev-parse', 'HEAD'), failed.failed.resetTo);
  assert.equal(failed.next[0].tool, null);
  assert.match(failed.next[0].why, /integração vermelha em B \(affected\)/);
});

test('CA-C2-9: check --issue da subtarefa reprova arquivo fora dos globs (commit, índice, árvore, novo) e aprova dentro', async () => {
  const root = await project();
  gitInit(root);
  const { plan } = await decomposeDag(root, 'P', { width: 2 });
  const dir = await finishSubtask(root, plan, 'A', 'src/a.js', 'export const a = 10;\n');
  assert.deepEqual(await subtaskScope(dir, 'A'), { name: 'agents:scope:A', status: 'passed' });
  await put(dir, 'src/c.js', 'export const c = 4;\n');
  await put(dir, 'src/b.js', 'export const b = 0;\n');
  git(dir, 'add', 'src/b.js');
  await put(dir, 'src/solto.js', 'export const x = 1;\n');
  await put(dir, '.nano/START.json', '{}');
  const scope = await subtaskScope(dir, 'A');
  assert.equal(scope.status, 'failed');
  assert.deepEqual(scope.violations.map((item) => item.file), ['src/b.js', 'src/c.js', 'src/solto.js']);
  assert.equal(await subtaskScope(dir, 'P'), null);
  const gates = await runGates(dir, { issue: 'A', skipProjectCommands: true });
  assert.equal(gates.checks.find((item) => item.name === 'agents:scope:A')?.status, 'failed');
  const other = await runGates(dir, { issue: 'P', skipProjectCommands: true });
  assert.equal(other.checks.some((item) => item.name.startsWith('agents:scope:')), false);
});
