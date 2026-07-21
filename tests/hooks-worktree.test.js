import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gitRun, hooksDir, hasHook } from '../src/core/git.js';
import { installHooks } from '../src/core/hooks.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-hooks-'));

async function git(root, args) {
  const result = await gitRun(root, args);
  assert.equal(result.ok, true, result.stderr);
}

async function createWorktreeScenario() {
  const root = await dir();
  await git(root, ['init']);
  await git(root, ['config', 'user.email', 'test@nano.local']);
  await git(root, ['config', 'user.name', 'Nano Test']);
  await writeFile(path.join(root, 'README.md'), '# Test\n');
  await git(root, ['add', '.']);
  await git(root, ['commit', '-m', 'initial']);
  const worktree = `${root}-wt`;
  await git(root, ['worktree', 'add', worktree, '-b', 'feat/hooks']);
  return { root, worktree };
}

test('hooksDir resolve git common dir dentro de worktree', async () => {
  const { root, worktree } = await createWorktreeScenario();
  const mainHooks = await hooksDir(root);
  const worktreeHooks = await hooksDir(worktree);
  assert.equal(worktreeHooks, mainHooks);
  await installHooks(worktree);
  assert.equal(await hasHook(root, 'pre-commit'), true);
  assert.equal(await hasHook(worktree, 'pre-push'), true);
});
