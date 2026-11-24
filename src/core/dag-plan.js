import path from 'node:path';
import { promises as fs } from 'node:fs';
import { listFiles } from './fs.js';
import { loadTraceInput } from './trace-input.js';
import { loadGraph } from './graph.js';
import { capacity } from './capacity.js';
import { headSha, worktreeRequest } from './git.js';
import { readPermissions } from './config.js';
import { buildDag } from './dag.js';
import { planDir, planFile } from './dag-scope.js';
import { call, human, tag, finish } from './next.js';

// `decompose` as a DAG (spec 007, C2). A subtask is an issue of the
// trace-input with `parent: <id>`; its `files` are the globs it owns. The plan
// is advice the host executes: the engine never spawns agents and does not
// create the subtask worktrees (RF-C2-6). It does write the plan, so that
// `check --issue <subtask>` and `integrate` read the same decomposition.

const posix = (value) => value.split(path.sep).join('/');

function asSubtask(issue) {
  return {
    id: issue.id, title: issue.title, files: issue.files ?? [], dependsOn: issue.dependsOn ?? [],
    acceptance: issue.acceptance ?? issue.acceptanceCriteria.map((criterion) => criterion.id)
  };
}

/** Parent issue and its subtasks, or null when `issue` has none. */
export async function subtasksOf(root, issue, options = {}) {
  const input = await loadTraceInput(root, { inputPath: options.inputPath, optional: true }).catch(() => null);
  const parent = input?.issues.find((item) => item.id === issue);
  if (!parent) return null;
  const children = input.issues.filter((item) => item.parent === issue);
  return children.length ? { parent, subtasks: children.map(asSubtask) } : null;
}

// RF-C2-5: a wave fits the machine — as many subagents as recommended, but no
// more than the heavy commands (each subtask runs its own checks) that fit.
export async function waveWidth(root, options = {}) {
  if (Number.isInteger(options.width) && options.width > 0) return { width: options.width, source: 'option' };
  const report = options.capacity ?? await capacity(root, options.capacityOptions);
  const maxSubagents = report.recommend.maxSubagents.value;
  const maxHeavyCommands = report.recommend.maxHeavyCommands.value;
  return { width: Math.max(1, Math.min(maxSubagents, maxHeavyCommands)), maxSubagents, maxHeavyCommands, source: 'capacity' };
}

async function repository(root) {
  const [files, graph] = await Promise.all([listFiles(root), loadGraph(root)]);
  return { known: files.map((file) => posix(path.relative(root, file))), deps: graph.deps };
}

function withWorktrees(subtasks) {
  return subtasks.map((subtask) => {
    const request = worktreeRequest('feat', subtask.id, subtask.title);
    return { ...subtask, branch: request.branch, worktree: request.dir };
  });
}

function blockedFix(plan) {
  const conflicts = plan.conflicts.slice(0, 5).map((item) => `${item.file}: ${item.subtasks.join(' e ')} (dono exclusivo por arquivo)`);
  return [...conflicts, ...plan.problems.slice(0, 5)];
}

// RF-C2-7: the first wave, one worktree step per subtask (next keeps 3 steps).
function decomposeNext(plan) {
  if (plan.status !== 'ready') return [tag(human(`decomposição bloqueada: ${plan.conflicts.length} conflito(s), ${plan.problems.length} problema(s); ajuste as subtarefas`, blockedFix(plan)), 'plan')];
  const byId = new Map(plan.subtasks.map((subtask) => [subtask.id, subtask]));
  return (plan.waves[0] ?? []).map((id) => {
    const subtask = byId.get(id);
    const why = `onda 1/${plan.waves.length}: ${id} em worktree própria; depois nano_start ${id} lá`;
    return tag(call('nano_create_worktree', { type: 'feat', id, title: subtask.title }, why), 'plan');
  });
}

async function writePlan(root, plan) {
  await fs.mkdir(planDir(root), { recursive: true });
  const file = planFile(root, plan.issue);
  await fs.writeFile(file, `${JSON.stringify(plan, null, 2)}\n`);
  return posix(path.relative(root, file));
}

/** The DAG plan of `issue`, or null when it has no subtasks (legacy decompose). */
export async function decomposeDag(root, issue, options = {}) {
  const found = await subtasksOf(root, issue, options);
  if (!found) return null;
  const [repo, width, base] = await Promise.all([repository(root), waveWidth(root, options), headSha(root)]);
  const dag = buildDag(found.subtasks, { ...repo, width: width.width });
  const plan = { schemaVersion: '1.0', issue, base, createdAt: new Date().toISOString(), status: dag.status, capacity: width, ...dag, subtasks: withWorktrees(dag.subtasks) };
  const file = await writePlan(root, plan);
  return { issue, plan, planFile: file, next: finish(decomposeNext(plan), { permissions: await readPermissions(root) }) };
}
