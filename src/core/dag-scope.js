import path from 'node:path';
import { promises as fs } from 'node:fs';
import { gitRun } from './git.js';
import { matchesAny } from './scope.js';
import { slug } from './text.js';

// Plan files of the decomposition DAG (spec 007, C2) and the scope gate of a
// subtask (RF-C2-11). Kept apart from dag-plan.js so gates.js, which every
// `check` loads, does not pull the graph, the capacity probe or trace-input.
//
// The plan lives in `.nano/state/dag/` of the checkout where `decompose` ran
// (local, outside git). A subtask runs in a linked worktree, which has its own
// `.nano/state/`: there the plan is found through the main checkout, the parent
// of the shared git directory.

export const planDir = (root) => path.join(root, '.nano', 'state', 'dag');
export const planFile = (root, issue) => path.join(planDir(root), `${slug(issue)}.json`);

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

// A linked worktree has a `.git` FILE; only then is the main checkout elsewhere.
async function mainCheckout(root) {
  const stat = await fs.stat(path.join(root, '.git')).catch(() => null);
  if (!stat?.isFile()) return null;
  const common = await gitRun(root, ['rev-parse', '--git-common-dir']);
  if (!common.ok) return null;
  const dir = path.resolve(root, common.stdout.trim());
  return path.basename(dir) === '.git' ? path.dirname(dir) : null;
}

async function plansIn(root) {
  const dir = planDir(root);
  const names = await fs.readdir(dir).catch(() => []);
  const plans = await Promise.all(names.filter((name) => name.endsWith('.json')).sort().map((name) => readJson(path.join(dir, name))));
  return plans.filter((plan) => plan && Array.isArray(plan.subtasks));
}

/** Plan of a parent issue: this checkout first, then the main one. */
export async function readPlan(root, issue) {
  const local = await readJson(planFile(root, issue));
  if (local) return local;
  const main = await mainCheckout(root);
  return main ? readJson(planFile(main, issue)) : null;
}

/** The plan and subtask entry of `issue` when it is a subtask of some plan. */
export async function findSubtask(root, issue) {
  if (!issue) return null;
  for (const where of [root, await mainCheckout(root)]) {
    if (!where) continue;
    for (const plan of await plansIn(where)) {
      const subtask = plan.subtasks.find((item) => item.id === issue);
      if (subtask) return { plan, subtask };
    }
  }
  return null;
}

const lines = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

/** Every path touched since `base`: commits, index, working tree and new files. */
export async function touchedFiles(root, base) {
  const [diff, untracked] = await Promise.all([
    gitRun(root, ['diff', '--name-only', base || 'HEAD']),
    gitRun(root, ['ls-files', '--others', '--exclude-standard'])
  ]);
  return [...new Set([...lines(diff.stdout), ...lines(untracked.stdout)])].sort();
}

/** `agents:scope:<subtask>` check entry, or null when `issue` is no subtask. */
export async function subtaskScope(root, issue) {
  const found = await findSubtask(root, issue);
  if (!found) return null;
  const files = await touchedFiles(root, found.plan.base);
  const outside = files.filter((file) => !file.startsWith('.nano/') && !matchesAny(file, found.subtask.files));
  const name = `agents:scope:${issue}`;
  if (!outside.length) return { name, status: 'passed' };
  const violations = outside.map((file) => ({ file, reason: 'fora dos arquivos da subtarefa' }));
  return { name, status: 'failed', message: `${outside.length} arquivo(s) fora de ${found.subtask.files.join(', ')}`, violations };
}

export async function subtaskScopeGate(root, options, checks) {
  if (!options.issue) return;
  const entry = await subtaskScope(root, options.issue).catch((error) => ({ name: `agents:scope:${options.issue}`, status: 'failed', message: error.message }));
  if (entry) checks.push(entry);
}
