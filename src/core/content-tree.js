import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { gitRun } from './git.js';
import { BOOKKEEPING } from './tree-state.js';

// Content identity of the working tree (spec 007, eval follow-up). The stateId
// names HEAD, so committing exactly what a check saw used to look like a new
// tree, and accept asked for another full check (eval: 12 of 16 runs). This is
// the tree oid git would write for the working copy, engine bookkeeping left
// out: the same content gives the same oid, before or after a commit.
//
// It runs on a throwaway copy of the index (GIT_INDEX_FILE), so the user's
// staging area is never touched; the copy keeps git's stat cache, so only the
// changed files are hashed. Objects it writes are ordinary loose objects that
// `git gc` prunes. Three git processes: computed after a green check and, on
// accept, only when the stateId no longer matches.

async function indexPath(root) {
  const result = await gitRun(root, ['rev-parse', '--git-path', 'index']);
  return result.ok ? path.resolve(root, result.stdout.trim()) : null;
}

async function withTempIndex(root, work) {
  const source = await indexPath(root);
  if (!source) return null;
  const temp = path.join(os.tmpdir(), `nano-index-${process.pid}-${randomBytes(6).toString('hex')}`);
  try {
    await fs.copyFile(source, temp).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    return await work({ GIT_INDEX_FILE: temp });
  } finally {
    await fs.rm(temp, { force: true });
  }
}

/** Tree oid of the working copy without engine bookkeeping; null without git.
 * Paths in it are relative to the repository top, which may sit above root. */
export async function contentTree(root) {
  try {
    return await withTempIndex(root, async (env) => {
      // Then every bookkeeping path leaves the copy, tracked ones included (a
      // committed .nano/memory), so a commit of it does not change the identity.
      // Excluding them in `add` instead fails when they are also ignored.
      const added = await gitRun(root, ['add', '-A', '--', '.'], { env });
      const removed = added.ok && await gitRun(root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...BOOKKEEPING], { env });
      const tree = removed?.ok && await gitRun(root, ['write-tree'], { env });
      return tree?.ok && /^[0-9a-f]{40,64}$/.test(tree.stdout.trim()) ? tree.stdout.trim() : null;
    });
  } catch {
    return null;
  }
}

// Marking a criterion is the DoD ritual itself, not a change any check judges:
// a diff that only ticks checkboxes in these files keeps the check valid.
const MARKING_FILES = new Set(['acceptance-criteria.md', 'trace-input.json']);
const WORK_ITEMS = '.nano/work-items/';
const CHECKBOX = /^(\s*[-*+]\s+)\[[ xX]\]/gm;
const MARK_KEYS = new Set(['checked', 'done', 'completed']);

export function isMarkingFile(rel) {
  const posix = rel.split(path.sep).join('/');
  const workItem = (posix.startsWith(WORK_ITEMS) || posix.includes(`/${WORK_ITEMS}`)) && posix.endsWith('.md');
  return MARKING_FILES.has(path.posix.basename(posix)) || workItem;
}

function unmarkJson(value) {
  if (Array.isArray(value)) return value.map(unmarkJson);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, MARK_KEYS.has(key) && typeof item === 'boolean' ? false : unmarkJson(item)]));
}

/** Content with every criterion mark cleared; null when it cannot be read. */
export function unmarked(rel, text) {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!rel.endsWith('.json')) return normalized.replace(CHECKBOX, '$1[ ]');
  try { return JSON.stringify(unmarkJson(JSON.parse(normalized))); } catch { return null; }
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

/**
 * Whether two content trees differ only by criterion marks: checkboxes in
 * acceptance-criteria.md / work items, or `checked` flags in trace-input.json.
 * Any other difference, a criterion's text included, answers false.
 */
export async function onlyMarkingChanges(root, before, after) {
  const diff = await gitRun(root, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', before, after]);
  if (!diff.ok) return false;
  const files = diff.stdout.split('\0').filter(Boolean);
  if (!files.length || !files.every(isMarkingFile)) return false;
  for (const rel of files) if (!(await onlyMarks(root, before, after, rel))) return false;
  return true;
}
