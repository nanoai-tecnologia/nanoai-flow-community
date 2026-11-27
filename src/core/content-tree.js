import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { gitRun } from './git.js';
import { copyIndex } from './git-index.js';
import { BOOKKEEPING } from './tree-state.js';

// Content identity of the working tree (spec 007, eval follow-up). The stateId
// names HEAD, so committing exactly what a check saw used to look like a new
// tree, and accept asked for another full check (eval: 12 of 16 runs). This is
// the tree oid git would write for the working copy, engine bookkeeping left
// out: the same content gives the same oid, before or after a commit.
//
// It runs on a throwaway copy of the index (GIT_INDEX_FILE), so the user's
// staging area is never touched; the copy keeps git's stat cache, so only the
// changed files are hashed. The copy lives next to the real index, inside the
// git dir, so a crash leaves nothing in the system temp. Objects it writes are
// ordinary loose objects that `git gc` prunes. Four git processes: computed
// after a green full check and, on accept, only when the stateId moved.

async function indexPath(root) {
  const result = await gitRun(root, ['rev-parse', '--git-path', 'index']);
  return result.ok ? path.resolve(root, result.stdout.trim()) : null;
}

export async function withTempIndex(root, work) {
  const source = await indexPath(root);
  if (!source) return null;
  const temp = path.join(path.dirname(source), `nano-index-${process.pid}-${randomBytes(6).toString('hex')}`);
  try {
    await copyIndex(source, temp).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    return await work({ GIT_INDEX_FILE: temp });
  } finally {
    await Promise.all([fs.rm(temp, { force: true }), fs.rm(`${temp}.lock`, { force: true })]);
  }
}

/** Tree oid of the working copy without engine bookkeeping; null without git.
 * Paths in it are relative to the repository top, which may sit above root:
 * it covers the whole repository, since a project in a subfolder may import
 * code from outside it (shared libraries of a monorepo). */
export async function contentTree(root) {
  try {
    return await withTempIndex(root, async (env) => {
      // Then every bookkeeping path leaves the copy, tracked ones included (a
      // committed .nano/memory), so a commit of it does not change the identity.
      // Excluding them in `add` instead fails when they are also ignored.
      const added = await gitRun(root, ['add', '-A', '--', ':/'], { env });
      const removed = added.ok && await gitRun(root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...BOOKKEEPING], { env });
      const tree = removed?.ok && await gitRun(root, ['write-tree'], { env });
      return tree?.ok && /^[0-9a-f]{40,64}$/.test(tree.stdout.trim()) ? tree.stdout.trim() : null;
    });
  } catch {
    return null;
  }
}

// Marking a criterion is the DoD ritual itself, not a change any check judges:
// a diff that only ticks criteria in these files keeps the check valid. Paths
// are relative to the project root and anchored, so a fixture with the same
// name (tests/fixtures/trace-input.json) is a file like any other.
const MARKING_PATHS = [
  /^(\.nano\/)?trace-input\.json$/,
  /^\.nano\/work-items\/[^/]+\.md$/,
  /^specs\/[^/]+\/(acceptance-criteria\.md|trace-input\.json)$/
];
const CHECKBOX = /^(\s*[-*+]\s+)\[[ xX]\]/gm;
// In acceptance-criteria.md, an unindented "Evidência:" line outside any
// checkbox item is a note about a criterion, not its text: no check reads that
// file (criteria come from trace-input). A line that continues a `- [ ]` item
// (indented, or lazy until a blank line) is the criterion's text and still has
// to match, like every other line (spec 007, 1.9.3: one of four stale accepts).
const EVIDENCE = /^(?:[-*+>][ \t]+)?(?:\*\*|__|\*|_)?(?:evid[eê]ncias?|evidences?)(?:\*\*|__|\*|_)?[ \t]*:/i;
const ITEM = /^\s*[-*+]\s+\[[ xX]\]/;
// The keys trace-input reads as a criterion mark (trace-input.js).
const MARK_KEYS = ['checked', 'done', 'completed'];

export function isMarkingFile(rel) {
  const posix = rel.split(path.sep).join('/');
  return MARKING_PATHS.some((pattern) => pattern.test(posix));
}

function unmarkCriterion(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
  return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, MARK_KEYS.includes(key) && typeof value === 'boolean' ? false : value]));
}

// Moving the card is the board protocol start and accept hand the agent; no
// check command reads it. The parts of the check that do (trace, accept) run
// again on accept when only marks moved (verification.js). The eval still found
// the move after a green check forcing another full check (1.9.1, and 3 of the
// 15 stale accepts of 1.8.0). Only these keys of an issue (provider aliases
// included, provider-input-adapters.js) are dropped: `files`, labels,
// milestone and the rest stay content. The issue `state` (trace-input.js:
// state ?? estado) is the card status: beside the column, accept and trace read
// it (accept.js isDone/doing, trace.js milestone-incomplete), both run again on
// accept, and start reads it live (start.js, never cached). If a verdict that
// reads it is ever cached or checked by a gate, this exclusion must go. The
// eval found an agent setting `state: doing` with the column after a green
// check (1.9.3 eval, T1).
const BOARD_KEYS = [
  'column', 'coluna', 'boardColumn', 'board_column', 'state', 'estado',
  'columnHistory', 'column_history', 'workflowHistory',
  'assignees', 'assignedTo', 'assigned_to'
];

function unmarkIssue(issue) {
  if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return unmarkJson(issue);
  return unmarkJson(Object.fromEntries(Object.entries(issue).filter(([key]) => !BOARD_KEYS.includes(key))));
}

// Only a mark of a criterion (an item of an `acceptanceCriteria` list) and the
// card position of an issue (an item of `issues`) are cleared; the same key
// anywhere else is content.
function unmarkJson(value) {
  if (Array.isArray(value)) return value.map(unmarkJson);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    if (key === 'acceptanceCriteria' && Array.isArray(item)) return [key, item.map(unmarkCriterion)];
    if (key === 'issues' && Array.isArray(item)) return [key, item.map(unmarkIssue)];
    return [key, unmarkJson(item)];
  }));
}

// Drops evidence lines (EVIDENCE) and the blank lines right before them.
function withoutEvidence(text) {
  const kept = [];
  let inItem = false;
  for (const line of text.split(/(?<=\n)/)) {
    const blank = !line.trim();
    if (!blank && !inItem && EVIDENCE.test(line)) {
      while (kept.length && !kept.at(-1).trim()) kept.pop();
      continue;
    }
    inItem = !blank && (inItem || ITEM.test(line));
    kept.push(line);
  }
  return kept.join('');
}

/** Content with every criterion mark, evidence line and card position cleared;
 * null when it cannot be read.
 * Line endings are kept: a line-ending change is a change. */
export function unmarked(rel, text) {
  if (!rel.endsWith('.json')) return (CRITERIA.test(rel) ? withoutEvidence(text) : text).replace(CHECKBOX, '$1[ ]');
  try { return JSON.stringify(unmarkJson(JSON.parse(text))); } catch { return null; }
}

async function blob(root, tree, rel) {
  const result = await gitRun(root, ['cat-file', 'blob', `${tree}:${rel}`]);
  return result.ok ? result.stdout : null;
}

async function onlyMarks(root, before, after, rel) {
  const [old, now] = await Promise.all([blob(root, before, rel), blob(root, after, rel)]);
  if (old === null || now === null) return false;
  const cleared = unmarked(rel, old);
  return cleared !== null && cleared === unmarked(rel, now);
}

// Tree paths are relative to the repository top; marking paths to the root.
async function rootRelative(root, files) {
  const result = await gitRun(root, ['rev-parse', '--show-prefix']);
  if (!result.ok) return null;
  const prefix = result.stdout.trim();
  return files.every((file) => file.startsWith(prefix)) ? files.map((file) => file.slice(prefix.length)) : null;
}

// A note is a regular file in the tree (paths from the tree top: --full-tree,
// not the cwd of a project in a subfolder): a symlink named `.md` (its blob is the
// target path) or a submodule is not text anyone wrote.
async function regularFile(root, tree, rel) {
  const result = await gitRun(root, ['ls-tree', '--full-tree', '-z', tree, '--', rel]);
  return result.ok && /^100(644|755) blob /.test(result.stdout);
}

// The notes the flow asks for once the work is green (eval of develop, spec
// 007: 4 of 18 runs): the execution plan, the DoD, the spec's prose and the
// changelog. No engine check judges them, and a full check for them reran the
// whole suite. Their edits keep the check valid; accept runs the trace again
// and reports them (verification:notes). Only Markdown, anchored at the
// project root, and never a criteria file: a criterion's text is what accept
// verifies, so acceptance-criteria.md takes only marks and evidence lines
// (EVIDENCE). A note must still exist: deleting one is a change like any other.
const NOTE_PATHS = [/^specs\/[^/]+\/(?:[^/]+\/)*[^/]+\.md$/, /^changelog\.md$/i];
const CRITERIA = /(^|\/)acceptance-criteria\.md$/i;

export function isNoteFile(rel) {
  const posix = rel.split(path.sep).join('/');
  return !CRITERIA.test(posix) && !isMarkingFile(posix) && NOTE_PATHS.some((pattern) => pattern.test(posix));
}

/**
 * How two content trees differ: `only` when every changed file is a criterion
 * mark (checkboxes in acceptance-criteria.md / work items, `checked` flags of
 * criteria, the card position of issues in trace-input.json) or a note
 * (`notes`, root-relative paths). Any other difference, a criterion's text
 * included, answers `only: false`.
 */
export async function ritualChanges(root, before, after) {
  const diff = await gitRun(root, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', before, after]);
  if (!diff.ok) return { only: false, notes: [] };
  const files = diff.stdout.split('\0').filter(Boolean);
  const local = files.length ? await rootRelative(root, files) : null;
  if (!local) return { only: false, notes: [] };
  const notes = [];
  for (const [index, rel] of files.entries()) {
    if (isNoteFile(local[index]) && (await regularFile(root, after, rel))) notes.push(local[index]);
    else if (!isMarkingFile(local[index]) || !(await onlyMarks(root, before, after, rel))) return { only: false, notes: [] };
  }
  return { only: true, notes };
}
