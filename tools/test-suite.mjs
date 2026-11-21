#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizedCommandEnvironment } from '../src/core/runner.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THRESHOLD = 80;
const COVERAGE_FLAGS = ['lines', 'branches', 'functions'];
const TRANSIENT_SPAWN = /\bspawn (?:EACCES|EBUSY|EPERM)\b|access is denied|permission denied|acesso negado\.?/i;

export function nodeTestArgs(help, coverage = false) {
  const args = ['--test'];
  if (help.includes('--test-concurrency')) args.push('--test-concurrency=1');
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
  const env = { ...sanitizedCommandEnvironment(), NANO_SLOT_HELD: process.env.NANO_SLOT_HELD || 'test-suite' };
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
  const args = [...nodeTestArgs(help, coverage), ...(selected.length ? selected : testFiles())];
  const result = spawnTests(args);
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  if (coverage) enforceLegacyCoverage(help, `${result.stdout}\n${result.stderr}`);
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
