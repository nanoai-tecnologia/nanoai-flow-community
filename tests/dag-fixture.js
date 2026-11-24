import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWorktree } from '../src/core/git.js';

// Shared fixture of the spec 007 C2 tests (dag.test.js, dag-integrate.test.js):
// a tiny project with a parent issue and three subtasks, git helpers and a
// recording check. Every temp dir is removed after the file's tests.

const temps = [];
test.after(async () => {
  for (const dir of temps) await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
});

export async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-dag-'));
  temps.push(dir);
  return dir;
}

export async function put(root, rel, text) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const NARROW = { recommend: { maxSubagents: { value: 8 }, maxHeavyCommands: { value: 2 } } };

export function issue(id, extra = {}) {
  return { id, title: `parte ${id}`, labels: ['ready'], milestone: 'M1', requirementIds: ['REQ-1'], acceptanceCriteria: [{ id: `CA-${id}`, text: `critério ${id}` }], ...extra };
}

// A imports nothing, B imports A (inferred dependency), C stands alone.
export async function project(children) {
  const root = await tempDir();
  await put(root, 'src/a.js', 'export const a = 1;\n');
  await put(root, 'src/b.js', "import { a } from './a.js';\nexport const b = a + 1;\n");
  await put(root, 'src/c.js', 'export const c = 3;\n');
  await put(root, '.gitignore', '.nano/state/\n.nano/cache/\n.worktrees/\n');
  const issues = [issue('P'), ...(children ?? [
    issue('A', { parent: 'P', files: ['src/a.js'] }),
    issue('B', { parent: 'P', files: ['src/b.js'], acceptance: ['CA-P'] }),
    issue('C', { parent: 'P', files: ['src/c.js', 'docs/c.md'] })
  ])];
  await put(root, '.nano/trace-input.json', JSON.stringify({ requirements: [{ id: 'REQ-1', text: 'r' }], milestones: [{ id: 'M1', title: 'm' }], issues }));
  return root;
}

export function gitInit(root) {
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'dag@test.local');
  git(root, 'config', 'user.name', 'dag test');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
}

// The host's part: worktree of the subtask, an edit, a commit there.
export async function finishSubtask(root, plan, id, rel, text) {
  const subtask = plan.subtasks.find((item) => item.id === id);
  const created = await createWorktree(root, 'feat', subtask.id, subtask.title);
  const dir = path.join(root, created.dir);
  await put(dir, rel, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', `subtarefa ${id}`);
  return dir;
}

export function recorder(verdict = () => true) {
  const calls = [];
  const check = async (dir, options) => {
    calls.push({ dir, ...options });
    const ok = await verdict(dir, options);
    return { status: ok ? 'passed' : 'failed', checks: ok ? [] : [{ name: 'commands:check', status: 'failed' }] };
  };
  return { calls, check };
}
