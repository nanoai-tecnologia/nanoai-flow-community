import { taskDiff, baseContent, currentContent } from './diff.js';
import { loadGraph, specResolver } from './graph.js';
import { extractImports } from './analyzers/imports.js';
import { gitRun } from './git.js';
import { matchesAny } from './scope.js';
import { isTestFile } from './tamper.js';
import { loadTraceInput } from './trace-input.js';

// Existing tests the issue may update without a human (spec 007, RF-A5-4):
// a behavior change the issue asks for usually means updating the tests that
// pin the old behavior, and asking a human for each one stalled interactive
// sessions (field report, 2026-11-27). A changed test is in scope when
//   - it is visible in the task diff, so oracle:tamper judges it (a removed
//     test, an emptied one, a skip or fewer asserts still fail there), and
//   - the issue named it in `files` at start (tracked tests only, recorded in
//     the snapshot and mirrored outside the project), or its version at the
//     base imports directly a code file the diff really changes (not only
//     comments or whitespace). Imports added during the task grant nothing,
//     and only direct imports count: a hub change does not unlock the suite.
// Tests outside that scope, git-ignored ones, configs, the runner and the
// contract stay frozen. Known limit: changing an expected value to match new
// behavior passes here; hidden criteria (B3) and the PR review judge it.

const slash = (rel) => String(rel).split('\\').join('/').replace(/^\.\//, '');

/** `files` of the issue in the trace input, as `start` sees it. */
export async function issueFiles(root, id, inputPath) {
  const input = await loadTraceInput(root, { inputPath, optional: true }).catch(() => null);
  return input?.issues?.find((item) => item.id === id)?.files ?? [];
}

async function trackedSet(root, rels) {
  if (!rels.length) return new Set();
  const listed = await gitRun(root, ['ls-files', '-z', '--', ...rels]);
  return new Set(listed.ok ? listed.stdout.split('\0').filter(Boolean).map(slash) : []);
}

/**
 * Scope recorded at start: the tracked test files the issue's `files` name,
 * globs expanded against the snapshot. `dropped`: entries that match no
 * tracked test (a directory, a typo, a git-ignored test), reported at start.
 */
export async function resolveStartScope(root, files, snapshotFiles) {
  const entries = Array.isArray(files) ? files.map(slash).filter(Boolean) : [];
  const tests = snapshotFiles.filter((rel) => isTestFile(rel));
  const matched = new Map(entries.map((entry) => [entry, /[*?]/.test(entry) ? tests.filter((rel) => matchesAny(rel, [entry])) : tests.filter((rel) => rel === entry)]));
  const tracked = await trackedSet(root, [...new Set([...matched.values()].flat())]);
  const scope = [...new Set([...matched.values()].flat().filter((rel) => tracked.has(rel)))].sort();
  return { scope, dropped: entries.filter((entry) => !matched.get(entry).some((rel) => tracked.has(rel))) };
}

// Code minus comments and whitespace: a change only there grants no scope.
const essence = (text) => String(text ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)(?:\/\/|#).*$/gm, '').replace(/\s+/g, '');

async function reallyChanged(root, base, code) {
  const out = new Set();
  for (const rel of code) if (essence(await baseContent(root, base, rel)) !== essence(await currentContent(root, rel))) out.add(rel);
  return out;
}

// Files the test imported directly at the base (string-literal refs apart).
async function baseImports(root, base, rel, resolve) {
  const text = await baseContent(root, base, rel);
  if (text === null) return [];
  return extractImports(rel, text).filter((spec) => !spec.startsWith('ref:')).flatMap((spec) => resolve(rel, spec));
}

/** `{ tests, reason }`: the subset of `candidates` (changed existing tests) the issue may update. */
export async function scopedTests(root, candidates, scope = [], options = {}) {
  if (!candidates.length) return { tests: [] };
  const diff = await taskDiff(root, options.base, options.memo).catch(() => null);
  if (!diff) return { tests: [], reason: 'sem diff da tarefa (git ausente ou sem base): só os files do start valem' };
  const visible = new Set(diff.files.map((file) => slash(file.path)));
  const inStart = new Set(scope);
  const changed = await reallyChanged(root, diff.base, [...visible].filter((rel) => !isTestFile(rel)));
  let resolve;
  try { resolve = specResolver((await loadGraph(root)).nodes); } catch (error) { return { tests: candidates.filter((rel) => visible.has(rel) && inStart.has(rel)), reason: `grafo indisponível: ${error.message}` }; }
  const tests = [];
  for (const rel of candidates.filter((item) => visible.has(item))) {
    if (inStart.has(rel) || (await baseImports(root, diff.base, rel, resolve)).some((target) => changed.has(target))) tests.push(rel);
  }
  return { tests };
}
