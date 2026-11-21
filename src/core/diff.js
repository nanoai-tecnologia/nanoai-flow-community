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
export async function resolveBase(root, base) {
  if (!(await gitRun(root, ['rev-parse', '--verify', 'HEAD'])).ok) return null;
  const refs = base ? [base] : await defaultRefs(root);
  for (const ref of refs) {
    const result = await gitRun(root, ['merge-base', 'HEAD', ref]);
    if (result.ok) return result.stdout.trim();
  }
  return base ? null : (await gitRun(root, ['rev-parse', 'HEAD'])).stdout.trim();
}

function parseNumstat(stdout) {
  return stdout.split(/\r?\n/).filter(Boolean).map((line) => {
    const [added, deleted, ...rest] = line.split('\t');
    return { path: rest.join('\t'), added: Number(added) || 0, deleted: Number(deleted) || 0 };
  });
}

function parseStatus(stdout) {
  return new Map(stdout.split(/\r?\n/).filter(Boolean).map((line) => {
    const [status, ...rest] = line.split('\t');
    return [rest.join('\t'), status[0]];
  }));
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

export async function changedFiles(root, base) {
  const numstat = await gitRun(root, ['diff', '--numstat', '--no-renames', base]);
  const status = parseStatus((await gitRun(root, ['diff', '--name-status', '--no-renames', base])).stdout ?? '');
  const tracked = parseNumstat(numstat.stdout ?? '').map((entry) => ({ ...entry, status: status.get(entry.path) ?? 'M' }));
  return [...tracked, ...(await untracked(root))].filter(isTaskFile);
}

export async function taskDiff(root, base) {
  const resolved = await resolveBase(root, base);
  if (!resolved) return null;
  const files = await changedFiles(root, resolved);
  return { base: resolved, files, lines: files.reduce((sum, file) => sum + file.added + file.deleted, 0) };
}

// Content of a file at the base, or null when it did not exist there.
export async function baseContent(root, base, rel) {
  const result = await gitRun(root, ['show', `${base}:${rel.split(path.sep).join('/')}`]);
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
