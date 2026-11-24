import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { gitRun } from './git.js';

// Identity of the working tree (spec 007, RF-A4-1): HEAD plus every local
// change to a non-ignored file, tracked or not. A verification proof is bound
// to it, so an edit after the full check — committed or not — invalidates the
// proof instead of riding on an unchanged HEAD sha.
//
// The spec states it as hash(HEAD + `git diff --binary HEAD` + untracked
// contents). This computes the same identity with ONE git process: `status
// --porcelain=v2 --branch` names HEAD and every path whose working copy differs
// from it (tracked or untracked, ignored left out); the working copy of those
// paths, read here, is exactly what the binary diff would carry. Each git spawn
// costs ~50–60 ms on Windows; three would eat most of the RNF-02 budget.

// Engine bookkeeping written by start/check/accept/receipt is evidence about
// the tree, not part of it: writing a receipt must not invalidate the proof it
// records.
export const BOOKKEEPING = [
  '.nano/receipts', '.nano/state', '.nano/cache', '.nano/memory', '.nano/history.jsonl', '.nano/usage.json',
  'START.json', 'START.md', 'TRACE.json', 'TRACE.md', 'ACCEPTANCE.json', 'ACCEPTANCE.md'
];
const STATUS = ['--no-optional-locks', 'status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all', '--no-renames', '--', '.', ...BOOKKEEPING.map((rel) => `:(exclude)${rel}`)];
const DELETED = '000000';
const READ_BATCH = 64;

// One status record → { path, mode } (mode of the working copy; "?" untracked).
// Field positions follow git-status(1), porcelain v2.
function record(token, next) {
  const fields = token.split(' ');
  if (token[0] === '?') return [{ path: token.slice(2), mode: '?' }];
  if (token[0] === '1') return [{ path: fields.slice(8).join(' '), mode: fields[5] }];
  if (token[0] === 'u') return [{ path: fields.slice(10).join(' '), mode: fields[6] }];
  if (token[0] === '2') return [{ path: fields.slice(9).join(' '), mode: fields[5] }, { path: next, mode: DELETED }];
  return [];
}

export function parseStatus(stdout) {
  const tokens = stdout.split('\0');
  let head = null;
  const entries = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.startsWith('# branch.oid ')) head = token.slice(13);
    entries.push(...record(token, tokens[index + 1]));
    if (token[0] === '2') index += 1;
  }
  return { head: /^[0-9a-f]{7,}$/.test(head ?? '') ? head : null, entries };
}

// Status paths are relative to the repository top, which may sit above root.
async function topLevel(root) {
  let dir = path.resolve(root);
  for (;;) {
    if (await fs.stat(path.join(dir, '.git')).then(() => true, () => false)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(root);
    dir = parent;
  }
}

async function contentHash(top, entry) {
  if (entry.mode === DELETED) return 'deleted';
  try {
    const file = path.join(top, entry.path);
    const bytes = entry.mode === '120000' ? Buffer.from(await fs.readlink(file)) : await fs.readFile(file);
    return createHash('sha256').update(bytes).digest('hex');
  } catch (error) {
    return error.code === 'EISDIR' ? 'dir' : 'missing';
  }
}

async function entryHashes(top, entries) {
  const out = [];
  for (let start = 0; start < entries.length; start += READ_BATCH) {
    out.push(...await Promise.all(entries.slice(start, start + READ_BATCH).map((entry) => contentHash(top, entry))));
  }
  return out;
}

/**
 * { head, stateId, changed } of the working tree. Nulls outside a repository
 * or without git: the proof then degrades as before (ADR 0005 §13). In a repo
 * with no HEAD yet, head is null and every file counts as untracked.
 */
export async function treeState(root) {
  const result = await gitRun(root, STATUS);
  if (!result.ok) return { head: null, stateId: null, changed: 0 };
  const { head, entries } = parseStatus(result.stdout);
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hashes = await entryHashes(await topLevel(root), entries);
  const digest = createHash('sha256').update(`${head ?? 'no-head'}\n`);
  entries.forEach((entry, index) => digest.update(`${entry.path}\0${entry.mode}\0${hashes[index]}\n`));
  return { head, stateId: `sha256:${digest.digest('hex')}`, changed: entries.length };
}
