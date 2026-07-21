import test from 'node:test';
import assert from 'node:assert/strict';
import { nodeTestArgs } from '../tools/test-suite.mjs';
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
