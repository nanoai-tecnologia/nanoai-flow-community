#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readdirSync, mkdtempSync } from 'node:fs';
import { availableParallelism, cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizedCommandEnvironment } from '../src/core/runner.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THRESHOLD = 80;
const COVERAGE_FLAGS = ['lines', 'branches', 'functions'];
const TRANSIENT_SPAWN = /\bspawn (?:EACCES|EBUSY|EPERM)\b|access is denied|permission denied|acesso negado\.?/i;

const CONCURRENCY_ENV = 'NANO_TEST_CONCURRENCY';
const CONCURRENCY_FLAG = '--concurrency=';

function cores() {
  return typeof availableParallelism === 'function' ? availableParallelism() : cpus().length;
}

// Test files run in parallel processes (each file is still its own process).
// One core stays free for this runner and for what `check` runs next to the
// suite (`static`). `--concurrency=N` or NANO_TEST_CONCURRENCY=N overrides it;
// 1 restores the old serial run.
export function testConcurrency(argv = [], env = process.env, available = cores()) {
  const flag = argv.findLast((arg) => arg.startsWith(CONCURRENCY_FLAG));
  const raw = flag !== undefined ? flag.slice(CONCURRENCY_FLAG.length) : env[CONCURRENCY_ENV];
  if (raw === undefined || raw.trim() === '') return Math.max(1, available - 1);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`Concorrência de testes inválida: "${raw}" (use um inteiro >= 1).`);
  return value;
}

export function nodeTestArgs(help, coverage = false, concurrency = 1) {
  const args = ['--test'];
  if (help.includes('--test-concurrency')) args.push(`--test-concurrency=${concurrency}`);
  if (!coverage) return args;
  if (!help.includes('--experimental-test-coverage')) throw new Error('Este Node não oferece coverage nativo para o test runner.');
  args.push('--experimental-test-coverage');
  for (const metric of COVERAGE_FLAGS) {
    const flag = `--test-coverage-${metric}`;
    if (help.includes(flag)) args.push(`${flag}=${THRESHOLD}`);
  }
  return args;
}

export { selectedFiles };

// Names of the failing tests in node:test output (TAP `not ok N - name` or the
// spec reporter's `✖ name (12ms)`), deduplicated, in order. Repeated at the end
// of stderr so a long log still shows them last.
export function failingTests(output) {
  const names = [];
  for (const line of String(output).split(/\r?\n/)) {
    const tap = line.match(/^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/);
    const spec = line.match(/^\s*✖ (.+?)(?: \([\d.]+m?s\))?$/);
    const name = (tap?.[1] ?? spec?.[1])?.trim();
    if (name && name !== 'failing tests:' && !names.includes(name)) names.push(name);
  }
  return names;
}

export function coverageSummary(output) {
  const match = output.match(/# all files\s+\|\s*([\d.]+)\s+\|\s*([\d.]+)\s+\|\s*([\d.]+)/);
  if (!match) return null;
  return { lines: Number(match[1]), branches: Number(match[2]), functions: Number(match[3]) };
}

// Explicit `.test.js` arguments run only those files: the `affected_command`
// of `check --affected` (spec 006) passes the tests that reach the diff.
function selectedFiles(argv) {
  return argv.filter((arg) => arg.endsWith('.test.js')).map((arg) => path.normalize(arg));
}

function testFiles() {
  const directory = path.join(ROOT, 'tests');
  return readdirSync(directory)
    .filter((name) => name.endsWith('.test.js'))
    .sort()
    .map((name) => path.join('tests', name));
}

function enforceLegacyCoverage(help, output) {
  if (help.includes('--test-coverage-lines')) return true;
  const summary = coverageSummary(output);
  if (!summary) throw new Error('O Node não produziu um resumo de coverage reconhecível.');
  const failures = Object.entries(summary).filter(([, value]) => value < THRESHOLD);
  if (!failures.length) return true;
  const detail = failures.map(([name, value]) => `${name}=${value}%`).join(', ');
  throw new Error(`Coverage abaixo de ${THRESHOLD}%: ${detail}.`);
}

function spawnTests(args) {
  let result;
  // The suite is itself one heavy run: commands its tests spawn must not queue
  // behind it for a slot of the cross-session semaphore (spec 006).
  // Snapshot mirrors of the thousands of temp projects the tests start stay in
  // a temp dir of this run, not in the user's ~/.nano/integrity.
  const integrity = process.env.NANO_INTEGRITY_DIR || mkdtempSync(path.join(tmpdir(), 'nano-integrity-suite-'));
  const env = { ...sanitizedCommandEnvironment(), NANO_SLOT_HELD: process.env.NANO_SLOT_HELD || 'test-suite', NANO_INTEGRITY_DIR: integrity };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    result = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    if (!result.error && (result.status === 0 || !TRANSIENT_SPAWN.test(output))) return result;
  }
  return result;
}

function run() {
  const coverage = process.argv.includes('--coverage');
  const helpResult = spawnSync(process.execPath, ['--help'], { encoding: 'utf8' });
  if (helpResult.error) throw helpResult.error;
  const help = `${helpResult.stdout}\n${helpResult.stderr}`;
  const selected = selectedFiles(process.argv.slice(2));
  const concurrency = testConcurrency(process.argv.slice(2));
  const args = [...nodeTestArgs(help, coverage, concurrency), ...(selected.length ? selected : testFiles())];
  const result = spawnTests(args);
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const failing = failingTests(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
    if (failing.length) process.stderr.write(`\nTestes que falharam (${failing.length}):\n${failing.map((name) => `  ✖ ${name}`).join('\n')}\n`);
    process.exitCode = result.status ?? 1;
    return;
  }
  if (coverage) enforceLegacyCoverage(help, `${result.stdout}\n${result.stderr}`);
}

// `process.exit` right after a large `process.stdout.write` drops what is still
// buffered when stdout is a pipe (Linux CI): the TAP output was cut around test
// 330 and the failing test never showed. Setting exitCode lets Node flush first.
if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
