import { spawn } from 'node:child_process';
import path from 'node:path';
import { slug } from './text.js';
import { exists } from './fs.js';

const BRANCH_TYPES = ['feat', 'fix', 'chore', 'hotfix'];
const TRANSIENT_SPAWN = new Set(['EPERM', 'EACCES', 'EBUSY']);
const TRANSIENT_STDERR = /access is denied|permission denied|resource busy|temporarily unavailable|unable to create .*\.lock|cannot lock ref|index\.lock.*file exists/i;
const NOT_A_REPOSITORY = /not a git repository/i;
const MAX_GIT_ATTEMPTS = 8;
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const WORKTREE_ISOLATION = Object.freeze({
  isolated: ['working-tree', 'index', 'HEAD'],
  shared: ['object-database', 'refs', 'git-config', 'git-hooks'],
  external: 'not-isolated'
});

function gitAttempt(root, args) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn('git', args, { cwd: root, windowsHide: true }); } catch (error) {
      resolve({ code: -1, stdout: '', stderr: `git não disponível: ${error.message}`, errorCode: error.code, ok: false });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      settled = true;
      resolve({ code: -1, stdout, stderr: `${stderr}git não disponível: ${error.message}`, errorCode: error.code, ok: false });
    });
    child.on('close', (code) => { if (!settled) resolve({ code, stdout, stderr, ok: code === 0 }); });
  });
}

async function isTransientGitFailure(root, args, result) {
  if (TRANSIENT_SPAWN.has(result.errorCode) || TRANSIENT_STDERR.test(result.stderr)) return true;
  // Alguns hosts Windows encerram git.exe com código não zero e sem qualquer
  // diagnóstico quando a criação do processo é temporariamente bloqueada.
  // Repetir é seguro porque qualquer erro Git real com mensagem continua
  // retornando imediatamente ao chamador.
  if (args[0] !== 'worktree' && result.code !== 0 && !result.stderr.trim()) return true;
  // Em Windows, um rev-parse pode observar transitoriamente o diretório .git
  // enquanto outro processo (antivírus/indexador) mantém o handle ocupado. Só
  // repetimos "not a repository" quando o marcador Git realmente existe.
  return NOT_A_REPOSITORY.test(result.stderr) && await exists(path.join(root, '.git'));
}

export async function gitRun(root, args) {
  let result;
  for (let attempt = 0; attempt < MAX_GIT_ATTEMPTS; attempt += 1) {
    result = await gitAttempt(root, args);
    if (result.ok || !(await isTransientGitFailure(root, args, result)) || attempt + 1 === MAX_GIT_ATTEMPTS) return result;
    await pause(75 * (attempt + 1));
  }
  return result;
}

export async function hooksDir(root) {
  const result = await gitRun(root, ['rev-parse', '--git-common-dir']);
  if (!result.ok) return null;
  return path.resolve(root, result.stdout.trim(), 'hooks');
}

export async function hasHook(root, name) {
  const dir = await hooksDir(root);
  return dir ? exists(path.join(dir, name)) : false;
}

export async function currentBranch(root) {
  const result = await gitRun(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return result.ok ? result.stdout.trim() : null;
}

export function validBranchName(name) {
  if (/^(main|master|develop|staging|HEAD)$/.test(name)) return true;
  return /^(feat|fix|chore|hotfix)\/[a-z0-9][a-z0-9._-]*$/.test(name);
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

function worktreeRequest(type, id, title) {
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
