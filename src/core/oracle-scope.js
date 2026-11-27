import { taskDiff } from './diff.js';
import { loadGraph, testsReaching } from './graph.js';
import { isTestFile } from './tamper.js';
import { loadTraceInput } from './trace-input.js';

// Existing tests the issue may update without a human (spec 007, autonomy):
// a behavior change the issue asks for usually means updating the tests that
// pin the old behavior, and asking a human for each one stalled interactive
// sessions (field report, 2026-11-27). A changed test is in scope when
//   - it is visible in the task diff, so oracle:tamper judges it (a removed
//     test, an emptied one, a skip or fewer asserts still fail there), and
//   - the issue named it in `files` at start (recorded in the snapshot,
//     mirrored outside the project), or it reaches code the diff changes
//     through the import graph.
// Tests outside that scope, git-ignored ones, configs, the runner and the
// contract stay frozen. Known limit: changing an expected value to match new
// behavior passes here; hidden criteria (B3) and the PR review judge it.

const slash = (rel) => String(rel).split('\\').join('/');

/** `files` of the issue in the trace input, as `start` sees it. */
export async function issueFiles(root, id, inputPath) {
  const input = await loadTraceInput(root, { inputPath, optional: true }).catch(() => null);
  return input?.issues?.find((item) => item.id === id)?.files ?? [];
}

/** Test files of the issue's `files` at start, as the snapshot keeps them. */
export const startScope = (files) => (Array.isArray(files) ? files.map(slash).filter((rel) => isTestFile(rel)) : []);

async function reachedTests(root, code) {
  if (!code.length) return [];
  try {
    return testsReaching(await loadGraph(root), code);
  } catch {
    return [];
  }
}

/** The subset of `candidates` (changed existing tests) the issue may update. */
export async function scopedTests(root, candidates, scope = []) {
  if (!candidates.length) return [];
  const diff = await taskDiff(root).catch(() => null);
  if (!diff) return [];
  const visible = new Set(diff.files.map((file) => slash(file.path)));
  const code = [...visible].filter((rel) => !isTestFile(rel));
  const allowed = new Set([...scope, ...(await reachedTests(root, code))]);
  return candidates.filter((rel) => visible.has(rel) && allowed.has(rel));
}
