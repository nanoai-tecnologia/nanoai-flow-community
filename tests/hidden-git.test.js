import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { hiddenGitLeak, hiddenGitGate } from '../src/core/hidden-git.js';

// Spec 008 (F3): the hidden acceptance dir must not be recoverable from the
// worktree git (commit, ref or stash), or the agent can read the oracle.

const git = (dir, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
async function project(gitignore) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-hid-'));
  await mkdir(path.join(dir, '.nano', 'hidden', 'I-1', 'CA-1'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'hidden', 'I-1', 'CA-1', 'oculto.test.js'), '// secret oracle\n');
  await writeFile(path.join(dir, 'src.js'), 'export const a = 1;\n');
  if (gitignore) await writeFile(path.join(dir, '.gitignore'), gitignore);
  git(dir, 'init', '-q');
  return dir;
}

test('hidden gitignored e nunca commitado: passa', async () => {
  const dir = await project('.nano/hidden/\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base');
  assert.equal((await hiddenGitLeak(dir)).status, 'passed');
});

test('hidden commitado (recuperável) reprova com fix', async () => {
  const dir = await project();
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base');
  const r = await hiddenGitLeak(dir);
  assert.equal(r.status, 'failed');
  assert.ok(r.where.includes('rastreado agora') && r.where.includes('em um commit/ref'));
  assert.match(r.fix[0], /git rm -r --cached/);
  assert.deepEqual((await hiddenGitGate(dir)).name, 'oracle:hidden-git');
});

test('sem git: skipped', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-hid-'));
  await mkdir(path.join(dir, '.nano', 'hidden'), { recursive: true });
  assert.equal((await hiddenGitLeak(dir)).status, 'skipped');
});

test('sem diretório hidden: skipped', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-hid-'));
  git(dir, 'init', '-q');
  assert.equal((await hiddenGitLeak(dir)).status, 'skipped');
});
