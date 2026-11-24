import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeTestArgs, testConcurrency, failingTests } from '../tools/test-suite.mjs';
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

test('failingTests extrai nomes do TAP e do reporter spec, sem repetir', () => {
  const output = [
    'ok 1 - passa',
    'not ok 2 - RNF-06: transcript lido em < 500 ms',
    '  ---',
    'not ok 3 - outro teste # TODO',
    '✖ failing tests:',
    '✖ RNF-06: transcript lido em < 500 ms (745.2ms)',
    '✖ terceiro (12ms)'
  ].join('\n');
  assert.deepEqual(failingTests(output), ['RNF-06: transcript lido em < 500 ms', 'outro teste', 'terceiro']);
  assert.deepEqual(failingTests('ok 1 - tudo verde\n# pass 1'), []);
});

test('suíte com teste falhando sai com código de erro, saída completa e resumo no fim', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-suite-'));
  const file = path.join(dir, 'falha.test.js');
  const filler = Array.from({ length: 300 }, (_, index) => `test('passa ${index}', () => {});`).join('\n');
  await writeFile(file, `import test from 'node:test';\nimport assert from 'node:assert/strict';\n${filler}\ntest('teste que falha de propósito', () => assert.equal(1, 2));\n`);
  const suite = fileURLToPath(new URL('../tools/test-suite.mjs', import.meta.url));
  // Without NODE_TEST_CONTEXT the nested run reports on its own instead of
  // streaming into this test run.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const result = spawnSync(process.execPath, [suite, file, '--concurrency=1'], { encoding: 'utf8', env: { ...env, NANO_SLOT_HELD: 'test' }, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 1, result.stderr);
  // TAP (`# fail 1`) in a pipe on CI, spec reporter (`ℹ fail 1`) elsewhere.
  assert.match(result.stdout, /^(?:#|ℹ) fail 1$/m, 'a saída do runner chegou inteira');
  assert.match(result.stderr, /Testes que falharam \(1\):\n {2}✖ teste que falha de propósito\n$/);
});

test('concorrência inválida é erro, não fallback silencioso', () => {
  for (const raw of ['0', '-2', '1.5', 'muitos']) {
    assert.throws(() => testConcurrency([], { NANO_TEST_CONCURRENCY: raw }, 8), /inválida/);
  }
  assert.throws(() => testConcurrency(['--concurrency=0'], {}, 8), /inválida/);
});
