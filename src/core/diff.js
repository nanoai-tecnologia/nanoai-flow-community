import path from 'node:path';
import { gitRun } from './git.js';
import { readProject } from './config.js';
import { readText, exists } from './fs.js';

// Diff of the task (spec 005, RF-17, RF-25): what changed between the base of
// the issue and the working tree — commits on the branch plus uncommitted and
// untracked files. The tier and tamper gates judge this diff, not the agent's
// own description of the change.

async function defaultRefs(root) {
  const branch = (await readProject(root))?.scm?.default_branch ?? 'main';
  return [`origin/${branch}`, branch];
}

// Explicit base wins; otherwise the merge-base with the default branch; on the
// default branch itself that is HEAD (only uncommitted work counts). Null
// without git or with an unknown explicit base: the gates then skip, they do
// not guess.
// `merge-base` also fails without HEAD, so the common case costs one git call;
// HEAD is only checked when no ref matched.
export async function resolveBase(root, base) {
  const refs = base ? [base] : await defaultRefs(root);
  for (const ref of refs) {
    const result = await gitRun(root, ['merge-base', 'HEAD', ref]);
    if (result.ok) return result.stdout.trim();
  }
  if (base) return null;
  const head = await gitRun(root, ['rev-parse', '--verify', 'HEAD']);
  return head.ok ? head.stdout.trim() : null;
}

// `git diff --raw --numstat` prints both in one call: raw lines (":<modes>
// <shas> <status>\t<path>") carry the status, the others the line counts.
function parseDiff(stdout) {
  const status = new Map();
  const counts = [];
  for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
    const [head, ...rest] = line.split('\t');
    if (line.startsWith(':')) status.set(rest.join('\t'), head.trim().split(/\s+/).at(-1)[0]);
    else counts.push({ path: rest.slice(1).join('\t'), added: Number(head) || 0, deleted: Number(rest[0]) || 0 });
  }
  return counts.map((entry) => ({ ...entry, status: status.get(entry.path) ?? 'M' }));
}

async function untracked(root) {
  const result = await gitRun(root, ['ls-files', '--others', '--exclude-standard']);
  const files = result.ok ? result.stdout.split(/\r?\n/).filter(Boolean) : [];
  const entries = [];
  for (const rel of files) {
    const text = await readText(path.join(root, rel), '');
    entries.push({ path: rel, status: 'A', added: text ? text.split(/\r?\n/).length : 0, deleted: 0 });
  }
  return entries;
}

// Engine bookkeeping (receipt log, override history, flow state) is evidence
// about the task, not part of it: it never counts toward tier or tamper.
const BOOKKEEPING = /^\.nano\/(receipts\/|state\/|history\.jsonl$)/;
const isTaskFile = (entry) => !BOOKKEEPING.test(entry.path.split('\\').join('/'));

// Paths are relative to the project root, tracked and untracked alike (`--relative`
// and `ls-files` both answer from root): a project in a subdirectory of the
// repository used to mix repo-top and root-relative paths.
export async function changedFiles(root, base) {
  const tracked = parseDiff((await gitRun(root, ['diff', '--raw', '--numstat', '--no-renames', '--relative', base])).stdout ?? '');
  return [...tracked, ...(await untracked(root))].filter(isTaskFile);
}

// `memo`: the per-invocation Map runCheck shares with accept. The tier and the
// tamper gates both read the task diff; one check computes it once (5 git
// calls saved per check).
export function taskDiff(root, base, memo) {
  const key = `\0taskDiff:${base ?? ''}`;
  if (memo?.has(key)) return memo.get(key);
  const pending = computeTaskDiff(root, base);
  memo?.set(key, pending);
  return pending;
}

async function computeTaskDiff(root, base) {
  const resolved = await resolveBase(root, base);
  if (!resolved) return null;
  const files = await changedFiles(root, resolved);
  return { base: resolved, files, lines: files.reduce((sum, file) => sum + file.added + file.deleted, 0) };
}

// Content of a file at the base, or null when it did not exist there.
export async function baseContent(root, base, rel) {
  const result = await gitRun(root, ['show', `${base}:./${rel.split(path.sep).join('/')}`]);
  return result.ok ? result.stdout : null;
}

export async function currentContent(root, rel) {
  const file = path.join(root, rel);
  return (await exists(file)) ? readText(file) : null;
}

// Added lines (without the leading "+") of one file, base → working tree.
export async function addedLines(root, base, rel) {
  const result = await gitRun(root, ['diff', '--no-renames', '-U0', base, '--', rel]);
  return (result.stdout ?? '').split(/\r?\n/).filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1));
}

// Added lines with their new-side line number ([{ line, text }]), so a gate can
// scope a metric to the lines the task actually touched (Sonar new-code). The
// hunk header `@@ -a,b +c,d @@` gives the first new-side line; each added line
// advances it, each context/removed line between hunks is skipped by -U0.
export function parseAddedLineNumbers(diff) {
  const out = [];
  let cursor = 0;
  for (const line of String(diff).split(/\r?\n/)) {
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) { cursor = Number(hunk[1]); continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) { out.push({ line: cursor, text: line.slice(1) }); cursor += 1; }
  }
  return out;
}

export async function addedLinesWithNumbers(root, base, rel) {
  const result = await gitRun(root, ['diff', '--no-renames', '-U0', base, '--', rel]);
  return parseAddedLineNumbers(result.stdout ?? '');
}
