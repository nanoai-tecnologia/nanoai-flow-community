import { gitRun } from './git.js';
import { withTempIndex, isMarkingFile, isNoteFile } from './content-tree.js';
import { BOOKKEEPING, treeState } from './tree-state.js';

// What a project command judges (spec 007, eval of develop): the cache of
// green results (check-cache.js) was keyed on the stateId, which names HEAD,
// so the receipt after a commit of exactly the checked content ran the whole
// suite again (nearly every receipt of the eval: `cached: []`). The same
// happened after ticking criteria, moving the card or writing the closing
// notes, the accept ritual itself (content-tree.js).
//
// This is the tree oid of the working copy of the whole repository (a test
// can import from outside a project in a subfolder), without engine
// bookkeeping and without the ritual files of the project: criteria marks,
// the board and the notes (regular files only). The same code gives the same
// oid before or after a commit. Without git it is null and the stateId stays
// the key.
//
// Limits, on purpose: a catalogued command that reads the notes or the
// criteria marks must say `cache: false`; CI runs without the local cache.
// Ignored files stay out, as in the stateId. A command line that calls git or
// a release/commit tool (git metadata: message, branch, tags) is not cached
// unless the catalog says `cache: true` (readsGit, check-cache.js).

const GIT_READER = /\b(git|commitlint|semantic-release|release-please|standard-version|changeset|lerna)\b/;

/** Whether a catalog command line reads git metadata the judged key leaves out. */
export const readsGit = (command) => GIT_READER.test(String(command?.command ?? ''));

const RITUAL_BATCH = 100;
const REGULAR = /^100(644|755) /;

// `ls-files` paths are relative to the project root (cwd), as the ritual
// patterns expect; a file outside the project is never ritual.
async function ritualEntries(root, env) {
  const listed = await gitRun(root, ['ls-files', '-s', '-z', '--', '.'], { env });
  if (!listed.ok) return null;
  return listed.stdout.split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t');
    return { mode: line.slice(0, tab), rel: line.slice(tab + 1) };
  }).filter((entry) => REGULAR.test(entry.mode) && (isMarkingFile(entry.rel) || isNoteFile(entry.rel))).map((entry) => entry.rel);
}

async function dropAll(root, env, files) {
  for (let start = 0; start < files.length; start += RITUAL_BATCH) {
    const batch = files.slice(start, start + RITUAL_BATCH).map((rel) => `:(literal)${rel}`);
    if (!(await gitRun(root, ['rm', '-q', '--cached', '--', ...batch], { env })).ok) return false;
  }
  return true;
}

/** Tree oid of what project commands judge; null without git. */
export async function judgedTree(root) {
  try {
    return await withTempIndex(root, async (env) => {
      const added = await gitRun(root, ['add', '-A', '--', ':/'], { env });
      const removed = added.ok && await gitRun(root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...BOOKKEEPING], { env });
      const ritual = removed?.ok ? await ritualEntries(root, env) : null;
      const dropped = ritual !== null && await dropAll(root, env, ritual);
      const tree = dropped && await gitRun(root, ['write-tree'], { env });
      return tree?.ok && /^[0-9a-f]{40,64}$/.test(tree.stdout.trim()) ? tree.stdout.trim() : null;
    });
  } catch {
    return null;
  }
}

/** Content part of a full-tree cache key for the current tree (`stateId`). */
export async function judgedContent(root, stateId) {
  const tree = await judgedTree(root);
  return tree ? `judged:${tree}` : stateId;
}

/** judgedContent for `stateId` only while it is the current tree; else the stateId itself. */
export async function judgedFor(root, stateId) {
  return (await treeState(root)).stateId === stateId ? judgedContent(root, stateId) : stateId;
}

const JUDGED = '\0judgedContent';
const MEASURED = '\0judgedMeasured';

/** judgedContent measured once per check memo, before any command runs, like its tree state. */
export function judgedOf(root, memo, stateId) {
  if (memo?.has(JUDGED)) return memo.get(JUDGED);
  const pending = judgedContent(root, stateId).then((content) => {
    memo?.set(MEASURED, content);
    return content;
  });
  memo?.set(JUDGED, pending);
  return pending;
}

/** What the check measured, for the receipt's command keys (null when nothing was cached). */
export const measuredJudged = (memo) => memo?.get(MEASURED) ?? null;

// The stateId and the judged content are measured apart (the check's state at
// its start, the content at the first cached command): a result is stored only
// when both still name the tree, so an edit reverted mid-check cannot file a
// result under content it never ran on.
export async function standing(root, items) {
  const now = (await treeState(root)).stateId;
  const same = items.filter((item) => item.before === now);
  if (!same.some((item) => item.judged)) return same;
  const judged = await judgedContent(root, now);
  return same.filter((item) => !item.judged || item.judged === judged);
}
