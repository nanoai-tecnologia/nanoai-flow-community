import path from 'node:path';
import { promises as fs } from 'node:fs';
import { gitRun } from './git.js';
import { listCommands } from './commands.js';
import { readQuality } from './policy.js';
import { loadGraph, isTestFile, rankedTestsReaching } from './graph.js';
import { treeState } from './tree-state.js';
import { progress } from './progress.js';
import { MUTABLE, mutantsFor, selectMutants } from './mutation.js';
import { makeWorkspace, dropWorkspace } from './mutation-workspace.js';
import { describe, runMutants, confirmSurvivors } from './mutation-exec.js';

export { makeWorkspace, dropWorkspace };

// Mutation testing restricted to the issue diff (spec 007, B2, RF-B2-3..RF-B2-8).
// A green run of the tests that reach the diff says little if the tests do not
// look at the changed lines: 77% of benchmark instances keep a surviving
// variant. Each mutant runs only the tests the import graph says reach its
// file, in a TEMPORARY COPY of the tree — the project on disk never holds a
// mutant, whatever happens to this process.

const MAX_FILES = 50;

const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
const posix = (value) => value.split('\\').join('/');

/**
 * `rules.mutation` of quality.yml: `enabled` (true), `tiers` ([complex]), `max_mutants` (20), `max_tests` (8),
 * `budget_seconds` (120). Only complex by default: on this repo a mutation pass adds ~2 min to an accept and
 * usually ends partial; standard opts in by listing it in `tiers`.
 */
export function mutationSettings(quality) {
  const rule = quality?.rules?.mutation;
  const raw = rule && typeof rule === 'object' ? rule : {};
  const count = (value, fallback) => Math.floor(positive(value, fallback));
  const tiers = Array.isArray(raw.tiers) && raw.tiers.length ? raw.tiers.map(String) : ['complex'];
  return { enabled: raw.enabled !== false, tiers, maxMutants: count(raw.max_mutants, 20), maxTests: count(raw.max_tests, 8), budgetSeconds: positive(raw.budget_seconds, 120) };
}

/** Line numbers (1-based) of `rel` that the diff against `base` adds or changes. */
export async function changedLines(root, base, rel) {
  const result = await gitRun(root, ['diff', '--no-renames', '--no-color', '-U0', base, '--', rel]);
  const lines = new Set();
  for (const match of String(result.stdout ?? '').matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    const [start, count] = [Number(match[1]), match[2] === undefined ? 1 : Number(match[2])];
    for (let line = start; line < start + count; line += 1) lines.add(line);
  }
  return lines;
}

const mutable = (rel) => MUTABLE.test(rel) && !/\.d\.ts$/.test(rel) && !isTestFile(rel) && !rel.startsWith('.nano/');
const everyLine = (text) => new Set(text.split('\n').map((_, index) => index + 1));

async function fileMutants(root, base, entry, sources) {
  const rel = posix(entry.path);
  const text = await fs.readFile(path.join(root, rel), 'utf8').catch(() => null);
  if (text === null) return [];
  sources.set(rel, text);
  const lines = await changedLines(root, base, rel);
  // An untracked file is not in `git diff`: every line of it is new.
  return mutantsFor(rel, text, lines.size || entry.status !== 'A' ? lines : everyLine(text));
}

async function diffMutants(root, diff, max, sources) {
  const files = diff.files.filter((entry) => entry.status !== 'D' && mutable(posix(entry.path))).slice(0, MAX_FILES);
  const all = [];
  for (const entry of files) all.push(...await fileMutants(root, diff.base, entry, sources));
  return selectMutants(all, max);
}

// Only kills and survivors score; invalid, timeout, error and unstable mutants
// are counted apart (zero counts are omitted).
function outcome(ctx, selected, results, uncovered) {
  const count = (verdict) => results.filter((item) => item.verdict === verdict).length;
  const survived = [...uncovered, ...results.filter((item) => item.verdict === 'survived')].map(({ verdict, item, ...rest }) => rest);
  const killed = count('killed');
  const apart = Object.fromEntries(['invalid', 'timeout', 'error', 'unstable'].map((verdict) => [verdict, count(verdict)]).filter(([, total]) => total));
  const partial = results.length + uncovered.length < selected.length;
  const status = survived.length ? 'survived' : partial ? 'partial' : killed ? 'passed' : 'inconclusive';
  return {
    status, mutants: selected.length, tested: killed + survived.length, killed, survived, partial, ...apart,
    ...(ctx.baselineRed.length ? { baselineRed: ctx.baselineRed } : {}), durationMs: Date.now() - ctx.startedAt
  };
}

// The budget may already be gone (generation is not free): nothing ran, partial.
async function inWorkspace(root, ctx, covered) {
  if (ctx.deadline <= Date.now()) return [];
  ctx.space = await makeWorkspace(root);
  try {
    return await confirmSurvivors(ctx, await runMutants(ctx, covered));
  } finally {
    await dropWorkspace(ctx.space);
  }
}

async function testsByFile(root, mutants, maxTests) {
  const graph = await loadGraph(root);
  const entry = (all) => ({ ranked: all.slice(0, maxTests), all });
  return new Map([...new Set(mutants.map((item) => item.file))].map((file) => [file, entry(rankedTestsReaching(graph, [file]))]));
}

const skipped = (reason) => ({ status: 'skipped', reason });

async function precondition(root, diff, options) {
  const settings = mutationSettings(options.quality ?? await readQuality(root));
  if (!settings.enabled) return { report: skipped('rules.mutation.enabled: false') };
  const test = (await listCommands(root)).test;
  if (typeof test?.affected_command !== 'string') return { report: skipped('catálogo sem affected_command no comando test: sem como rodar só os testes afetados') };
  if (!diff) return { report: skipped('sem diff da issue (sem git ou base desconhecida)') };
  return { settings, test };
}

function allRed(ctx, covered, tested) {
  return !tested.length && covered.length > 0 && ctx.baselineRed.length === new Set(covered.map((item) => item.file)).size;
}

/** Runs the diff mutants. `{ report }`; `report.survived` lists the surviving mutants. */
export async function runMutation(root, diff, options = {}) {
  const ready = await precondition(root, diff, options);
  if (ready.report) return ready.report;
  const startedAt = Date.now();
  const sources = new Map();
  const selected = await diffMutants(root, diff, ready.settings.maxMutants, sources);
  if (!selected.length) return { ...skipped('nenhuma linha de código mutável no diff'), mutants: 0 };
  const tests = await testsByFile(root, selected, ready.settings.maxTests);
  const uncovered = selected.filter((item) => !tests.get(item.file).all.length).map((item) => describe(item, 0));
  const covered = selected.filter((item) => tests.get(item.file).all.length);
  progress(`mutação: ${selected.length} mutantes no diff (${covered.length} com testes que alcançam)`);
  const ctx = { test: ready.test, tests, sources, startedAt, baselineRed: [], timeoutMs: (ready.test.timeout_seconds ?? 300) * 1000, deadline: startedAt + ready.settings.budgetSeconds * 1000 };
  const tested = covered.length ? await inWorkspace(root, ctx, covered) : [];
  if (allRed(ctx, covered, tested)) return { ...skipped('os testes afetados falham na cópia sem mutação (baseline vermelho)'), mutants: selected.length };
  return outcome(ctx, selected, tested, uncovered);
}

/** Mutation report with the tree state checked before and after (RF-B2-4). */
export async function mutationOfTree(root, diff, options = {}) {
  const before = (await treeState(root)).stateId;
  const report = await runMutation(root, diff, options);
  const after = (await treeState(root)).stateId;
  return { ...report, treeIntact: before === after };
}
