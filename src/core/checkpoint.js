import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { gitRun } from './git.js';
import { copyIndex } from './git-index.js';
import { treeState, BOOKKEEPING } from './tree-state.js';
import { updateIssueState } from './flow-state.js';
import { human } from './next.js';

// Verified checkpoint with rollback (spec 007, B5, RF-B5-1..RF-B5-4). Each
// revision after a green state is a chance to make it worse — correctness drops
// from 0.820 to 0.673 between the 1st and the 2nd revision. After every green
// check of an issue that ran the project commands, the tree it verified is kept
// as a commit under `refs/nano/checkpoints/<issue>`, built through a temporary
// index: the user's index, branch and working tree are never touched. When a
// later check gets worse, `next` offers the exact git command to go back; the
// engine never applies it.

export const CHECKPOINT_PREFIX = 'refs/nano/checkpoints/';
// A bookkeeping commit, not the user's: a fixed identity, so it works without
// user.name/user.email and never impersonates anyone.
const IDENTITY = { GIT_AUTHOR_NAME: 'nano-engine', GIT_AUTHOR_EMAIL: 'nano-engine@localhost', GIT_COMMITTER_NAME: 'nano-engine', GIT_COMMITTER_EMAIL: 'nano-engine@localhost' };

/** Ref of an issue's checkpoint; the issue id is folded into a valid ref component. */
export function checkpointRef(issue) {
  const component = String(issue).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.{2,}/g, '.').replace(/^[.-]+|\.lock$|[.]+$/g, '');
  return `${CHECKPOINT_PREFIX}${component || 'issue'}`;
}

function gitWith(root, args, env) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? '') }));
  });
}

// The tree of the working copy (tracked + untracked, not ignored, no engine
// bookkeeping), written from a COPY of the index: stat data is kept, so only
// changed files are hashed, and the real index stays as it was.
async function workingTree(root) {
  const indexPath = await gitRun(root, ['rev-parse', '--git-path', 'index']);
  if (!indexPath.ok) return null;
  const temp = path.join(os.tmpdir(), `nano-checkpoint-${randomBytes(6).toString('hex')}.index`);
  try {
    await copyIndex(path.resolve(root, indexPath.stdout.trim()), temp).catch(() => {});
    const env = { GIT_INDEX_FILE: temp };
    // Excluding bookkeeping by pathspec fails once git ignores it ("paths are
    // ignored"): add everything, then drop bookkeeping from the copy.
    const added = await gitWith(root, ['add', '-A', '--', '.'], env);
    const dropped = added.ok ? await gitWith(root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...BOOKKEEPING], env) : added;
    const tree = dropped.ok ? await gitWith(root, ['write-tree'], env) : dropped;
    return tree.ok ? tree.stdout.trim() : null;
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

async function snapshotCommit(root, issue, state) {
  const tree = await workingTree(root);
  if (!tree) return null;
  const parent = state.head ? ['-p', state.head] : [];
  const commit = await gitWith(root, ['commit-tree', tree, ...parent, '-m', `nano checkpoint ${issue} ${state.stateId}`], IDENTITY);
  if (!commit.ok) return null;
  const sha = commit.stdout.trim();
  const updated = await gitWith(root, ['update-ref', '-m', `nano checkpoint ${issue}`, checkpointRef(issue), sha], {});
  return updated.ok ? sha : null;
}

/**
 * Records the checkpoint of a green check with project commands (RF-B5-1).
 * Skipped when the tree moved since the check measured it: the checkpoint must
 * be the tree the check verified, not a later one.
 */
export async function recordCheckpoint(root, issue, result) {
  // Only a full-suite green is a verified checkpoint: a rollback target must be a
  // tree the whole suite passed, never an affected subset (spec 008 cost wave).
  if (!issue || result?.status !== 'passed' || result.projectCommandsRun !== true || !result.stateId) return null;
  if (result.affected && result.affected.mode !== 'full') return null;
  const state = await treeState(root);
  if (state.stateId !== result.stateId) return null;
  const commit = await snapshotCommit(root, issue, state);
  if (!commit) return null;
  const checkpoint = { stateId: state.stateId, ref: checkpointRef(issue), commit, mode: result.affected?.mode ?? 'full', at: new Date().toISOString() };
  await updateIssueState(root, issue, (current) => ({ ...current, checkpoint }));
  return checkpoint;
}

/** Exact git commands to inspect and restore a checkpoint. */
export function rollbackCommands(checkpoint) {
  return {
    inspect: `git diff ${checkpoint.ref}`,
    restore: `git restore --source=${checkpoint.ref} --worktree -- .`
  };
}

// RF-B5-2: worse = a code failure (infra does not count) in a tree other than
// the checkpoint's. Optional and never first: fixing forward stays the default.
export function rollbackStep(issue, checkpoint, result) {
  if (!issue || !checkpoint?.ref || result?.status === 'passed' || result?.stateId === checkpoint.stateId) return null;
  const failed = (result?.checks ?? []).filter((check) => check.status === 'failed' && check.failureClass !== 'infra');
  if (!failed.length) return null;
  const commands = rollbackCommands(checkpoint);
  const fix = [`inspecione: ${commands.inspect}`, `restaure: ${commands.restore}`, 'arquivos criados depois do checkpoint ficam; confira com git status e rode o check'];
  return { ...human(`check piorou desde o último verde verificado (${checkpoint.at}); alternativa: volte ao checkpoint em vez de remendar`, fix), optional: true };
}

/** Appends the optional rollback step after the planned ones (at most 3 steps). */
export function withRollback(steps, step) {
  return step && steps.length < 3 ? [...steps, step] : steps;
}
