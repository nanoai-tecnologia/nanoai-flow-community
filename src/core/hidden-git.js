import path from 'node:path';
import { exists } from './fs.js';
import { gitRun } from './git.js';
import { hiddenDir } from './hidden-dir.js';

// Spec 008 (F3, 2609.17817): the hidden acceptance checks must not be reachable
// from the worktree's own git — an agent that recovers them from a commit, a
// ref or the stash can read the oracle. This gate fails when the hidden dir is
// tracked now, appears in any commit of any ref, or sits in the stash. Keeping
// it gitignored and never committed is the fix. Zero-token, offline.

async function reachable(root, dir) {
  const tracked = await gitRun(root, ['ls-files', '--', dir]);
  if (!tracked.ok) return { skipped: true };
  const history = await gitRun(root, ['log', '--all', '--format=%H', '-1', '--', dir]);
  const stash = await gitRun(root, ['log', '-g', '--format=%H', '-1', '--glob=refs/stash', '--', dir]);
  return {
    where: [tracked.stdout.trim() && 'rastreado agora', history.stdout.trim() && 'em um commit/ref', stash.stdout.trim() && 'no stash'].filter(Boolean)
  };
}

/** { status, where?, reason? }: fails when the hidden dir leaked into git. */
export async function hiddenGitLeak(root) {
  const dir = await hiddenDir(root);
  if (!(await exists(path.join(root, dir)))) return { status: 'skipped', reason: 'sem diretório hidden' };
  const { skipped, where } = await reachable(root, dir);
  if (skipped) return { status: 'skipped', reason: 'sem git' };
  if (!where.length) return { status: 'passed' };
  return { status: 'failed', where, fix: [`${dir} alcançável pelo git (${where.join(', ')}): o agente pode recuperar o gabarito. Tire do histórico e ignore: git rm -r --cached ${dir}; adicione ${dir}/ ao .gitignore.`] };
}

/** Gate wrapper for gates.js (`oracle:hidden-git`). */
export async function hiddenGitGate(root) {
  const result = await hiddenGitLeak(root);
  const message = result.where ? result.where.join(', ') : result.reason;
  return { name: 'oracle:hidden-git', status: result.status === 'failed' ? 'failed' : 'passed', ...(message ? { message } : {}), ...(result.fix ? { fix: result.fix } : {}) };
}
