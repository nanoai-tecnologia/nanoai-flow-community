import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCommand } from '../src/core/runner.js';

async function projectWith(commandsYml, extra = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-gate-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'commands.yml'), commandsYml);
  if (extra.project) await writeFile(path.join(dir, '.nano', 'project.yml'), extra.project);
  if (extra.trace) await writeFile(path.join(dir, '.nano', 'trace-input.json'), extra.trace);
  return dir;
}

// --- runComposed with opt-in parallel ---------------------------------------

const PARALLEL_CATALOG = `commands:
  ok1:
    command: node -e "console.log('a')"
    safe: true
  ok2:
    command: node -e "console.log('b')"
    safe: true
  fail:
    command: node -e "process.exit(3)"
    safe: true
  gate:
    parallel: true
    composed_of:
      - ok1
      - fail
      - ok2
  serial_gate:
    composed_of:
      - ok1
      - fail
      - ok2
`;

test('runComposed parallel:true roda TODOS os filhos (não para no 1º erro)', async () => {
  const dir = await projectWith(PARALLEL_CATALOG);
  const result = await runCommand(dir, 'gate');
  assert.equal(result.ok, false); // the `fail` child fails the aggregate
  const names = result.results.map((r) => r.name).sort();
  assert.deepEqual(names, ['fail', 'ok1', 'ok2']); // but every child ran
});

test('runComposed serial (sem flag) preserva o comportamento: para no 1º erro', async () => {
  const dir = await projectWith(PARALLEL_CATALOG);
  const result = await runCommand(dir, 'serial_gate');
  assert.equal(result.ok, false);
  assert.equal(result.results.at(-1).name, 'fail'); // stopped at `fail`
  assert.ok(!result.results.some((r) => r.name === 'ok2')); // `ok2` never ran
});

const SLEEP_CATALOG = `commands:
  s1:
    command: node -e "setTimeout(() => process.exit(0), 700)"
    safe: true
  s2:
    command: node -e "setTimeout(() => process.exit(0), 700)"
    safe: true
  par:
    parallel: true
    composed_of:
      - s1
      - s2
  ser:
    composed_of:
      - s1
      - s2
`;

async function timed(dir, name) {
  const started = Date.now();
  const result = await runCommand(dir, name);
  return { ok: result.ok, elapsed: Date.now() - started };
}

test('runComposed parallel roda concorrente (wall-clock < soma em série)', async () => {
  const dir = await projectWith(SLEEP_CATALOG);
  const serial = await timed(dir, 'ser');
  const parallel = await timed(dir, 'par');
  assert.equal(parallel.ok, true);
  // Relative to the serial run of the same catalog: spawn cost (high on Windows)
  // cancels out; concurrent saves about one full sleep (700ms) over the sum.
  assert.ok(parallel.elapsed < serial.elapsed - 350, `paralelo ${parallel.elapsed}ms vs serial ${serial.elapsed}ms`);
});

const NESTED_CATALOG = `commands:
  a:
    command: node -e "console.log('a')"
    safe: true
  bad:
    command: node -e "process.exit(1)"
    safe: true
  c:
    command: node -e "console.log('c')"
    safe: true
  chain:
    composed_of:
      - a
      - bad
      - c
  top:
    parallel: true
    composed_of:
      - chain
`;

test('filho composto sob parallel roda em SÉRIE e para no 1º erro interno', async () => {
  const dir = await projectWith(NESTED_CATALOG);
  const result = await runCommand(dir, 'top');
  assert.equal(result.ok, false);
  const chain = result.results.find((r) => r.name === 'chain');
  assert.equal(chain.results.at(-1).name, 'bad'); // order preserved, stopped at `bad`
  assert.ok(!chain.results.some((r) => r.name === 'c')); // `c` never ran
});

// --- visibility: per-step progress on stderr ----------------------------------

async function captureStderr(fn) {
  const original = process.stderr.write.bind(process.stderr);
  let captured = '';
  process.stderr.write = (chunk) => { captured += chunk; return true; };
  try { await fn(); } finally { process.stderr.write = original; }
  return captured;
}

test('runComposed emite início/fim de cada etapa em stderr', async () => {
  const dir = await projectWith(PARALLEL_CATALOG);
  const out = await captureStderr(() => runCommand(dir, 'gate'));
  assert.match(out, /▶ ok1/);       // a step start
  assert.match(out, /[✔✘] fail/);   // a step end with status
});

test('NANO_QUIET=1 silencia o progresso', async () => {
  const dir = await projectWith(PARALLEL_CATALOG);
  process.env.NANO_QUIET = '1';
  const out = await captureStderr(() => runCommand(dir, 'gate'));
  delete process.env.NANO_QUIET;
  assert.doesNotMatch(out, /▶ ok1/);
});
