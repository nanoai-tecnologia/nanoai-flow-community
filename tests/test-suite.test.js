import test from 'node:test';
import assert from 'node:assert/strict';
import { nodeTestArgs, testConcurrency } from '../tools/test-suite.mjs';
import { sanitizedCommandEnvironment } from '../src/core/runner.js';

test('runner preserva isolamento entre arquivos e limita concorrência quando suportado', () => {
  const help = '--test-concurrency=... --test-isolation=... --experimental-test-coverage';
  const args = nodeTestArgs(help);
  assert.deepEqual(args, ['--test', '--test-concurrency=1']);
  assert.ok(!args.some((arg) => arg.startsWith('--test-isolation')));
});

test('runner remove variáveis Git locais herdadas de hooks', () => {
  const env = { Path: 'bin', GIT_DIR: 'repo.git', git_work_tree: 'checkout', GIT_SSH_COMMAND: 'ssh' };
  const clean = sanitizedCommandEnvironment(env);
  assert.deepEqual(clean, { Path: 'bin', GIT_SSH_COMMAND: 'ssh' });
});

test('concorrência padrão deixa um núcleo livre e nunca cai abaixo de 1', () => {
  assert.equal(testConcurrency([], {}, 8), 7);
  assert.equal(testConcurrency([], {}, 1), 1);
  assert.equal(testConcurrency([], { NANO_TEST_CONCURRENCY: '' }, 4), 3);
});

test('--concurrency vence NANO_TEST_CONCURRENCY e 1 volta à execução serial', () => {
  assert.equal(testConcurrency([], { NANO_TEST_CONCURRENCY: '3' }, 8), 3);
  assert.equal(testConcurrency(['--concurrency=1'], { NANO_TEST_CONCURRENCY: '3' }, 8), 1);
  assert.deepEqual(nodeTestArgs('--test-concurrency=...', false, 5), ['--test', '--test-concurrency=5']);
});

test('concorrência inválida é erro, não fallback silencioso', () => {
  for (const raw of ['0', '-2', '1.5', 'muitos']) {
    assert.throws(() => testConcurrency([], { NANO_TEST_CONCURRENCY: raw }, 8), /inválida/);
  }
  assert.throws(() => testConcurrency(['--concurrency=0'], {}, 8), /inválida/);
});
