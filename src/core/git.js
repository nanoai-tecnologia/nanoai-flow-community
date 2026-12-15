import { spawn } from 'node:child_process';
import { promises as nodeFs } from 'node:fs';
import path from 'node:path';
import { slug } from './text.js';

// Local instead of the one in fs.js on purpose: fs.js now asks this module what
// git considers visible, and importing back would close a cycle. Keeping this
// module a leaf is what makes that dependency legible.
async function pathExists(target) {
  try {
    await nodeFs.access(target);
    return true;
  } catch {
    return false;
  }
}

const BRANCH_TYPES = ['feat', 'fix', 'chore', 'hotfix'];
const TRANSIENT_SPAWN = new Set(['EPERM', 'EACCES', 'EBUSY']);
const TRANSIENT_STDERR = /access is denied|permission denied|resource busy|temporarily unavailable|unable to create .*\.lock|cannot lock ref|index\.lock.*file exists/i;
const NOT_A_REPOSITORY = /not a git repository/i;
// Commands whose non-zero exit is an ANSWER, not a failure: `check-ignore`
// exits 1 to say "not ignored", silently. Without this list the retry below
// reads that silence as a flaky process and asks eight more times.
const ANSWERS_BY_EXIT_CODE = new Set(['worktree', 'check-ignore']);
const MAX_GIT_ATTEMPTS = 8;
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const WORKTREE_ISOLATION = Object.freeze({
  isolated: ['working-tree', 'index', 'HEAD'],
  shared: ['object-database', 'refs', 'git-config', 'git-hooks'],
  external: 'not-isolated'
});

// Streams decode as UTF-8 text: a multi-byte character split across two
// chunks stays intact instead of turning into replacement characters, so a
// path or diff reads the same on every run (the tree state hashes it).
function gitAttempt(root, args, env) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn('git', args, { cwd: root, windowsHide: true, ...(env ? { env: { ...process.env, ...env } } : {}) }); } catch (error) {
      resolve({ code: -1, stdout: '', stderr: `git não disponível: ${error.message}`, errorCode: error.code, ok: false });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      settled = true;
      resolve({ code: -1, stdout, stderr: `${stderr}git não disponível: ${error.message}`, errorCode: error.code, ok: false });
    });
    child.on('close', (code) => { if (!settled) resolve({ code, stdout, stderr, ok: code === 0 }); });
  });
}

async function isTransientGitFailure(root, args, result) {
  if (TRANSIENT_SPAWN.has(result.errorCode) || TRANSIENT_STDERR.test(result.stderr)) return true;
  // Some Windows hosts exit git.exe with a non-zero code and no diagnostic at
  // all when process creation is temporarily blocked. Retrying is safe because
  // any real Git error with a message still returns to the caller immediately.
  if (!ANSWERS_BY_EXIT_CODE.has(args[0]) && result.code !== 0 && !result.stderr.trim()) return true;
  // On Windows a rev-parse may transiently observe the .git directory while
  // another process (antivirus/indexer) holds the handle busy. We only retry
  // "not a repository" when the Git marker actually exists.
  return NOT_A_REPOSITORY.test(result.stderr) && await pathExists(path.join(root, '.git'));
}

// `options.env`: extra environment for this git call (e.g. GIT_INDEX_FILE).
export async function gitRun(root, args, options = {}) {
  let result;
  for (let attempt = 0; attempt < MAX_GIT_ATTEMPTS; attempt += 1) {
    result = await gitAttempt(root, args, options.env);
    if (result.ok || !(await isTransientGitFailure(root, args, result)) || attempt + 1 === MAX_GIT_ATTEMPTS) return result;
    await pause(75 * (attempt + 1));
  }
  return result;
}

// The files git would show under `root`: tracked, plus untracked ones it does
// not ignore. This is the question the walkers actually have — "should this file
// be looked at?" — instead of "does its directory name appear in a list we
// maintain by hand?".
//
// Asking git rather than parsing .gitignore ourselves is deliberate. Git is the
// authority on how those patterns resolve: negations, per-directory files,
// .git/info/exclude, core.excludesFile. A reimplementation agrees with it right
// up until the project uses one of those, and then disagrees silently.
//
// One process, not one `check-ignore` per path. Run inside a subdirectory it
// lists only that subtree, with paths relative to it, which is exactly what a
// listFiles(subdir) caller wants.
//
// Returns null outside a repository or with no git installed; the caller keeps
// walking by name list. The engine does not stop working because git is absent
// (ADR 0005 §13).
export async function visibleFiles(root) {
  const result = await gitRun(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (!result.ok) return null;
  return new Set(result.stdout.split('\0').filter(Boolean).map((rel) => path.resolve(root, rel)));
}

// Whether git ignores a single path. Separate from visibleFiles because a
// watcher cannot use a snapshot: it has to keep firing for files created after
// it started, and a cached list would never contain them. Here the caller holds
// one path and wants an answer about it now.
//
// False outside a repository, so a project without git keeps being watched.
export async function isIgnored(root, target) {
  const result = await gitRun(root, ['check-ignore', '-q', '--', target]);
  return result.code === 0;
}

export async function hooksDir(root) {
  const result = await gitRun(root, ['rev-parse', '--git-common-dir']);
  if (!result.ok) return null;
  return path.resolve(root, result.stdout.trim(), 'hooks');
}

export async function hasHook(root, name) {
  const dir = await hooksDir(root);
  return dir ? pathExists(path.join(dir, name)) : false;
}

export async function currentBranch(root) {
  const result = await gitRun(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return result.ok ? result.stdout.trim() : null;
}

// Null outside a repository or with no git: verification proof then degrades to
// "a full green receipt exists" instead of binding to a commit (ADR 0005 §13).
export async function headSha(root) {
  const result = await gitRun(root, ['rev-parse', 'HEAD']);
  return result.ok ? result.stdout.trim() : null;
}

const DEFAULT_BRANCH_PREFIXES = ['feat', 'fix', 'chore', 'hotfix', 'release'];

// Resolves the branch-name pattern from the branch_convention policy. A full
// `pattern` string wins; otherwise `extra_prefixes` extend the gitflow defaults
// (e.g. `claude` for cloud-agent branches). Unsafe entries are dropped so the
// policy cannot inject regex metacharacters.
export function branchNamePattern(config = {}) {
  if (typeof config.pattern === 'string' && config.pattern.trim()) {
    try { return new RegExp(config.pattern); } catch { /* malformed: fall back to defaults */ }
  }
  const extra = Array.isArray(config.extra_prefixes) ? config.extra_prefixes : [];
  const prefixes = [...DEFAULT_BRANCH_PREFIXES, ...extra].filter((prefix) => typeof prefix === 'string' && /^[a-z][a-z0-9-]*$/.test(prefix));
  return new RegExp(`^(${prefixes.join('|')})/[a-z0-9][a-z0-9._-]*$`);
}

// Gitflow: feat/fix/chore go to develop, release/<versão> takes develop to
// main, hotfix/ starts from main. `config` is the branch_convention policy;
// without it the historical gitflow prefixes apply unchanged.
export function validBranchName(name, config) {
  if (/^(main|master|develop|staging|HEAD)$/.test(name)) return true;
  return branchNamePattern(config).test(name);
}

async function registeredWorktree(root, branch) {
  const result = await gitRun(root, ['worktree', 'list', '--porcelain']);
  if (!result.ok) return null;
  return result.stdout.split(/\r?\n\r?\n/).find((block) => block.includes(`branch refs/heads/${branch}`)) ?? null;
}

async function recoverInterruptedWorktree(root, branch, dir, reason) {
  let block = await registeredWorktree(root, branch);
  if (!block) {
    const retry = await gitRun(root, ['worktree', 'add', '--lock', '--reason', reason, dir, branch]);
    if (!retry.ok) return { ok: false, stderr: retry.stderr };
    block = await registeredWorktree(root, branch);
  }
  if (!block) return { ok: false, stderr: 'worktree não apareceu no registro do Git após recuperação' };
  if (!block.includes(`locked ${reason}`)) {
    const lock = await gitRun(root, ['worktree', 'lock', '--reason', reason, dir]);
    if (!lock.ok) return { ok: false, stderr: lock.stderr };
  }
  return { ok: true };
}

export function worktreeRequest(type, id, title) {
  if (!BRANCH_TYPES.includes(type)) throw new Error(`tipo inválido: ${type}. Use: ${BRANCH_TYPES.join(', ')}`);
  if (!id || !title) throw new Error('worktree precisa de id e título');
  const name = `${type}-${id}-${slug(title)}`;
  return { branch: `${type}/${id}-${slug(title)}`, dir: path.join('.worktrees', name), reason: `nano issue ${id}` };
}

async function assertBranchAvailable(root, branch) {
  const before = await gitRun(root, ['branch', '--list', branch]);
  if (!before.ok) throw new Error((before.stderr || 'não foi possível verificar a branch').trim());
  if (before.stdout.trim()) throw new Error(`branch já existe: ${branch}`);
}

async function addWorktree(root, request) {
  const { branch, dir, reason } = request;
  const result = await gitRun(root, ['worktree', 'add', '--lock', '--reason', reason, '-b', branch, dir]);
  if (result.ok) return;
  const interrupted = !result.stderr.trim() || /^\s*Preparing worktree[^\r\n]*\s*$/i.test(result.stderr);
  const recovered = interrupted ? await recoverInterruptedWorktree(root, branch, dir, reason) : { ok: false, stderr: result.stderr };
  if (!recovered.ok) throw new Error((recovered.stderr || result.stderr || 'git worktree falhou').trim());
}

export async function createWorktree(root, type, id, title) {
  const request = worktreeRequest(type, id, title);
  await assertBranchAvailable(root, request.branch);
  await addWorktree(root, request);
  return {
    branch: request.branch,
    dir: request.dir,
    locked: true,
    lockReason: request.reason,
    isolation: WORKTREE_ISOLATION,
    rule: 'uma issue + uma branch + uma worktree + uma responsabilidade por executor'
  };
}
