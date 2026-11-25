import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, stat, utimes } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentTree } from '../src/core/content-tree.js';
import { recordCheckpoint } from '../src/core/checkpoint.js';
import { treeState } from '../src/core/tree-state.js';
import { copyIndex } from '../src/core/git-index.js';

// The engine builds trees from a throwaway copy of the index (GIT_INDEX_FILE):
// content tree (A4 follow-up) and checkpoint (B5). Git trusts an entry's stat
// only for a file older than the index file ("racy git", second granularity).
// A copy with a fresh mtime made a file rewritten in the same second as the
// index, with the same size, look unchanged, and the old tree was written:
// accept-content-state failed 3 of 20 runs on Linux, and this scenario 10 of
// 10 (v1.9.2). Windows git does not show it, so the Linux CI is the guard.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Index written and file rewritten inside one second, tree computed in the next
// one: what a check longer than a second hits. Starting at the top of a second
// keeps the first two in the same second.
async function rewrittenInIndexSecond() {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-racy-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  await writeFile(path.join(root, '.gitignore'), '.nano/\n');
  const ms = Date.now() % 1000;
  if (ms > 100) await sleep(1005 - ms);
  await writeFile(path.join(root, 'a.js'), 'export const answer = 42;\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  await writeFile(path.join(root, 'a.js'), 'export const answer = 43;\n');
  await sleep(1100);
  return { root, oldTree: git('rev-parse', 'HEAD^{tree}'), git };
}

test('contentTree relê arquivo reescrito no segundo do índice, mesmo tamanho (racy git)', async () => {
  const { root, oldTree } = await rewrittenInIndexSecond();
  const tree = await contentTree(root);
  assert.ok(tree);
  assert.notEqual(tree, oldTree, 'a árvore de conteúdo traz o 43, não a do commit');
});

test('checkpoint relê arquivo reescrito no segundo do índice, mesmo tamanho (racy git)', async () => {
  const { root, oldTree, git } = await rewrittenInIndexSecond();
  const state = await treeState(root);
  const checkpoint = await recordCheckpoint(root, 'I-1', { status: 'passed', projectCommandsRun: true, stateId: state.stateId });
  assert.ok(checkpoint?.commit);
  assert.notEqual(git('rev-parse', `${checkpoint.commit}^{tree}`), oldTree, 'o checkpoint guarda o 43');
  assert.equal(git('show', `${checkpoint.commit}:a.js`), 'export const answer = 43;');
});

test('toda cópia de índice para GIT_INDEX_FILE passa por copyIndex', async () => {
  const dir = path.join(ROOT, 'src', 'core');
  const offenders = [];
  for (const name of (await readdir(dir)).filter((file) => file.endsWith('.js'))) {
    const text = await readFile(path.join(dir, name), 'utf8');
    if (!/GIT_INDEX_FILE\s*:/.test(text)) continue;
    if (/copyFile\(/.test(text) || !/copyIndex\(/.test(text)) offenders.push(name);
  }
  assert.deepEqual(offenders, [], 'um índice temporário copiado sem os tempos do original perde arquivos reescritos');
});

test('copyIndex: a cópia nunca fica mais nova que o índice, no mesmo segundo', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-copy-index-'));
  const source = path.join(dir, 'index');
  await writeFile(source, 'DIRC');
  const past = new Date(Date.now() - 3_600_000 + 0.789);
  await utimes(source, past, past);
  await copyIndex(source, path.join(dir, 'copy'));
  const [original, copy] = await Promise.all([stat(source), stat(path.join(dir, 'copy'))]);
  assert.equal(Math.floor(copy.mtimeMs / 1000), Math.floor(original.mtimeMs / 1000));
  assert.ok(copy.mtimeMs <= original.mtimeMs, `cópia ${copy.mtimeMs} > original ${original.mtimeMs}`);
  assert.equal(await readFile(path.join(dir, 'copy'), 'utf8'), 'DIRC');
});
