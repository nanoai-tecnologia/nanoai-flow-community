import path from 'node:path';
import { promises as fs } from 'node:fs';
import { runShell } from './shell.js';
import { applyMutant, languageOf } from './mutation.js';

// Runs the diff mutants inside the temporary copy (spec 007, B2, RF-B2-3,
// RF-B2-5). Only a test failure is a kill. Each mutant gets one verdict:
// - `invalid`: the mutant does not compile (`node --check`, Python `compile`); out of the score;
// - `timeout` / `error`: its own timeout, or a crash before any assertion
//   (import or syntax error, spawn failure); out of the score;
// - `unstable`: the unmutated tests of its file failed when run again after
//   the kills, so those kills say nothing; out of the score;
// - `killed` / `survived`: the tests failed / passed.

const quote = (file) => (/\s/.test(file) ? `"${file}"` : file);
const testLine = (test, tests) => test.affected_command.replace('{tests}', tests.map(quote).join(' '));
// No bytecode cache in the copy: a mutant of the same size written in the same
// second as the cached source would run the stale `.pyc` and survive.
const runTests = (dir, line, ms) => runShell(line, dir, { firstMs: Math.max(1000, Math.round(ms)), next: async () => 0 }, { PYTHONDONTWRITEBYTECODE: '1' });
export const describe = (item, tests) => ({ file: item.file, line: item.line, operator: item.operator, original: item.original, replacement: item.replacement, tests });

// A compiler that cannot start (no interpreter) never makes a mutant invalid.
async function compiles(ctx, item, file) {
  const line = languageOf(item.file)?.compile?.(file);
  if (!line) return true;
  const run = await runTests(ctx.space.dir, line, 30_000);
  return run.ok || run.code === null || run.timedOut;
}

export function verdictOf(run, file) {
  if (run.ok) return 'survived';
  if (run.timedOut) return 'timeout';
  const crash = languageOf(file)?.crash;
  return run.code === null || crash?.test(`${run.stdout}\n${run.stderr}`) ? 'error' : 'killed';
}

// A mutant cut short by the BUDGET (not by its own timeout) is not counted:
// a verdict must come from the tests, never from the clock of this run.
async function runMutant(ctx, item, tests) {
  const limit = Math.min(ctx.deadline - Date.now(), ctx.timeoutMs);
  const file = path.join(ctx.space.dir, item.file);
  const original = ctx.sources.get(item.file);
  await fs.writeFile(file, applyMutant(original, item));
  try {
    if (!(await compiles(ctx, item, file))) return { ...describe(item, tests.length), item, verdict: 'invalid' };
    const run = await runTests(ctx.space.dir, testLine(ctx.test, tests), limit);
    if (run.timedOut && limit < ctx.timeoutMs) return null;
    return { ...describe(item, tests.length), item, verdict: verdictOf(run, item.file) };
  } finally {
    await fs.writeFile(file, original);
  }
}

// Mutants grouped by file, in selection order: one baseline per file serves
// all of its mutants.
function byFile(mutants) {
  const groups = new Map();
  for (const item of mutants) groups.set(item.file, [...(groups.get(item.file) ?? []), item]);
  return groups;
}

// The file's tests, unmutated, in the copy: 'ok', 'red' (not the diff's fault:
// the file is skipped) or 'cut' (the budget ran out first).
async function fileBaseline(ctx, file) {
  const limit = Math.min(ctx.timeoutMs, ctx.deadline - Date.now());
  const run = await runTests(ctx.space.dir, testLine(ctx.test, ctx.tests.get(file).ranked), limit);
  if (run.ok) return 'ok';
  return run.timedOut && limit < ctx.timeoutMs ? 'cut' : 'red';
}

// First pass: the tests most specific to the file (graph rank, capped at
// max_tests), so a hub file does not run the whole suite per mutant. Kills
// stand only if the unmutated tests still pass afterwards.
async function runFile(ctx, items, results) {
  const own = [];
  for (const item of items) {
    if (ctx.deadline <= Date.now()) break;
    const result = await runMutant(ctx, item, ctx.tests.get(item.file).ranked);
    if (!result) break;
    own.push(result);
  }
  const kills = own.filter((result) => result.verdict === 'killed');
  if (kills.length && ctx.deadline > Date.now() && (await fileBaseline(ctx, items[0].file)) === 'red') for (const result of kills) result.verdict = 'unstable';
  results.push(...own);
  return own.length === items.length;
}

export async function runMutants(ctx, mutants) {
  const results = [];
  for (const [file, items] of byFile(mutants)) {
    const baseline = ctx.deadline > Date.now() ? await fileBaseline(ctx, file) : 'cut';
    if (baseline === 'cut') break;
    if (baseline === 'red') ctx.baselineRed.push(file);
    else if (!(await runFile(ctx, items, results))) break;
  }
  return results;
}

// A survivor of the capped set is re-run against EVERY test that reaches the
// file before it counts; without budget left it stays `unconfirmed` (never a blocker).
export async function confirmSurvivors(ctx, results) {
  for (const [index, result] of results.entries()) {
    const { ranked, all } = ctx.tests.get(result.file);
    if (result.verdict !== 'survived' || all.length <= ranked.length) continue;
    const again = ctx.deadline > Date.now() ? await runMutant(ctx, result.item, all) : null;
    results[index] = again ?? { ...result, unconfirmed: true };
  }
  return results;
}
