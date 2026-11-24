import path from 'node:path';
import { execFile } from 'node:child_process';
import { gitRun } from './git.js';
import { slug } from './text.js';
import { readPermissions } from './config.js';
import { readPlan } from './dag-scope.js';
import { call, human, tag, finish } from './next.js';

// Verified integration of the decomposition DAG (spec 007, C2; CAID, arXiv
// 2603.21489): finished subtasks are merged in topological order into an
// integration branch, in a worktree of its own, each merge followed by the
// check of what it affects and the full check at the end. A red merge names
// the subtask and stops — no automatic fix. The user's checkout is never
// touched (no checkout, no reset there), nothing is pushed and nothing reaches
// production (RF-C2-8..RF-C2-10).
//
// `check` is injected (flow.js passes runCheck), like the oracle of rank.js: a
// test of the merge order hands in a narrower one and this module does not
// depend on checks.js.

// One git call, no retry: a merge or an `--is-ancestor` answers with its exit
// code, and gitRun's retry would read a silent "no" as a flaky process.
function gitOnce(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
  });
}

const lines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

function integrationTarget(root, plan) {
  const name = slug(plan.issue);
  return { branch: `feat/${name}-integration`, dir: path.join('.worktrees', `integration-${name}`), reason: `nano integration ${plan.issue}` };
}

async function registeredPath(root, branch) {
  const list = await gitRun(root, ['worktree', 'list', '--porcelain']);
  const block = list.stdout.split(/\r?\n\r?\n/).find((item) => item.includes(`branch refs/heads/${branch}`));
  return block?.match(/^worktree (.+)$/m)?.[1] ?? null;
}

// Creates the integration worktree from the plan base, or resumes it.
async function openTarget(root, plan) {
  const target = integrationTarget(root, plan);
  const existing = await registeredPath(root, target.branch);
  if (existing) return { ...target, abs: path.resolve(existing), resumed: true };
  const branchExists = (await gitOnce(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${target.branch}`])).ok;
  const args = branchExists ? [target.dir, target.branch] : ['-b', target.branch, target.dir, plan.base];
  const added = await gitRun(root, ['worktree', 'add', '--lock', '--reason', target.reason, ...args]);
  if (!added.ok) throw new Error(`integrate: worktree de integração falhou: ${added.stderr.trim()}`);
  return { ...target, abs: path.resolve(root, target.dir), resumed: false };
}

async function branchReady(root, base, branch) {
  if (!(await gitOnce(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).ok) return `branch ${branch} não existe`;
  const ahead = await gitOnce(root, ['rev-list', '--count', `${base}..${branch}`]);
  return Number(ahead.stdout.trim()) > 0 ? null : `branch ${branch} sem commits à frente da base`;
}

const failedGates = (result) => (result.checks ?? []).filter((item) => item.status === 'failed').map((item) => item.name);

async function mergeConflict(abs, subtask, merge) {
  const files = lines((await gitOnce(abs, ['diff', '--name-only', '--diff-filter=U'])).stdout);
  await gitOnce(abs, ['merge', '--abort']);
  return { failure: { subtask: subtask.id, stage: 'merge', files, gates: [], message: (merge.stderr || merge.stdout).trim().split(/\r?\n/).slice(-3).join(' ') } };
}

// Merge one subtask, check what it affects; red = back to the last green point.
async function mergeOne(abs, subtask, check, options) {
  const before = (await gitOnce(abs, ['rev-parse', 'HEAD'])).stdout.trim();
  const merge = await gitOnce(abs, ['merge', '--no-ff', '--no-edit', '-m', `nano: integra ${subtask.id}`, subtask.branch]);
  if (!merge.ok) return mergeConflict(abs, subtask, merge);
  const files = lines((await gitOnce(abs, ['diff', '--name-only', before, 'HEAD'])).stdout);
  const result = await check(abs, { affected: true, base: before, skipProjectCommands: options.skipProjectCommands });
  if (result.status !== 'passed') {
    await gitOnce(abs, ['reset', '--hard', before]);
    return { failure: { subtask: subtask.id, stage: 'affected', files, gates: failedGates(result), resetTo: before } };
  }
  return { entry: { id: subtask.id, branch: subtask.branch, sha: (await gitOnce(abs, ['rev-parse', 'HEAD'])).stdout.trim(), files } };
}

// The next subtask's fate: wait, skip as already merged, or merge.
async function integrateOne(root, plan, target, subtask, state) {
  const waiting = subtask.dependsOn.filter((dep) => !state.done.has(dep));
  if (waiting.length) return { pending: { id: subtask.id, reason: `depende de ${waiting.join(', ')}` } };
  const notReady = await branchReady(root, plan.base, subtask.branch);
  if (notReady) return { pending: { id: subtask.id, reason: notReady, missing: notReady.endsWith('não existe') } };
  if ((await gitOnce(target.abs, ['merge-base', '--is-ancestor', subtask.branch, 'HEAD'])).ok) return { entry: { id: subtask.id, branch: subtask.branch, already: true } };
  return mergeOne(target.abs, subtask, state.check, state.options);
}

async function mergeAll(root, plan, target, report, state) {
  const byId = new Map(plan.subtasks.map((subtask) => [subtask.id, subtask]));
  for (const id of plan.waves.flat()) {
    const outcome = await integrateOne(root, plan, target, byId.get(id), state);
    if (outcome.failure) return outcome.failure;
    if (outcome.pending) report.pending.push(outcome.pending);
    else {
      state.done.add(id);
      report.integrated.push(outcome.entry);
    }
  }
  return null;
}

async function fullCheck(target, report, state) {
  const fresh = report.integrated.filter((entry) => !entry.already);
  const result = await state.check(target.abs, { skipProjectCommands: state.options.skipProjectCommands });
  if (result.status === 'passed') return null;
  const files = [...new Set(fresh.flatMap((entry) => entry.files ?? []))].sort();
  return { subtask: null, subtasks: report.integrated.map((entry) => entry.id), stage: 'full', files, gates: failedGates(result) };
}

function failureStep(failure, report) {
  const who = failure.subtask ?? `subtarefas ${failure.subtasks.join(', ')}`;
  const fix = [`arquivos: ${failure.files.slice(0, 10).join(', ') || '-'}`, `gates: ${failure.gates.join(', ') || failure.message || '-'}`, `worktree de integração: ${report.worktree}`];
  return human(`integração vermelha em ${who} (${failure.stage}); corrija na worktree da subtarefa e rode integrate de novo`, fix);
}

// What the host does after the integration. Green = a human reviews the PR.
function integrateNext(report, plan) {
  if (report.failed) return [failureStep(report.failed, report)];
  if (!report.pending.length) return [human(`integração verde em ${report.branch}; abra o PR para revisão (merge em produção é humano)`, [`worktree: ${report.worktree}`])];
  const byId = new Map(plan.subtasks.map((subtask) => [subtask.id, subtask]));
  const startable = report.pending.filter((item) => item.missing).map((item) => byId.get(item.id));
  if (!startable.length) return [human(`aguardando subtarefas: ${report.pending.map((item) => item.id).join(', ')}; rode integrate quando estiverem prontas`)];
  return startable.map((subtask) => tag(call('nano_create_worktree', { type: 'feat', id: subtask.id, title: subtask.title }, `próxima onda: ${subtask.id} em worktree própria; depois nano_start ${subtask.id} lá`), 'plan'));
}

async function loadReadyPlan(root, issue) {
  if (!issue) throw new Error('integrate: issue mãe obrigatória (--issue)');
  const plan = await readPlan(root, issue);
  if (!plan) throw new Error(`integrate: plano de ${issue} não encontrado; rode nano_plan { action: "decompose" } antes`);
  if (plan.status !== 'ready' || !plan.base) throw new Error(`integrate: plano de ${issue} ${plan.status}${plan.base ? '' : ' sem base git'}; resolva antes de integrar`);
  return plan;
}

/** Integrates the finished subtasks of `options.issue` (RF-C2-8..RF-C2-10). */
export async function integrateSubtasks(root, options = {}, check) {
  if (typeof check !== 'function') throw new Error('integrateSubtasks: check (função de check) é obrigatório');
  const plan = await loadReadyPlan(root, options.issue);
  const target = await openTarget(root, plan);
  const report = { issue: plan.issue, branch: target.branch, worktree: target.dir, base: plan.base, resumed: target.resumed, integrated: [], pending: [], failed: null };
  const state = { done: new Set(), check, options };
  report.failed = await mergeAll(root, plan, target, report, state);
  if (!report.failed && report.integrated.some((entry) => !entry.already)) report.failed = await fullCheck(target, report, state);
  report.status = report.failed ? 'failed' : report.pending.length ? 'partial' : 'passed';
  return { ...report, next: finish(integrateNext(report, plan), { permissions: await readPermissions(root) }) };
}
