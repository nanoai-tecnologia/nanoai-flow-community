import { globToRegex } from './scope.js';

// Decomposition DAG (spec 007, C2). Pure: subtasks + the file universe + the
// import edges in, ownership, dependencies and waves out. CAID (arXiv
// 2603.21489) is the reference: a manager builds the dependency graph, each
// subtask runs in its own worktree, integration is a test-verified merge. The
// IO around it (trace-input, graph, capacity, plan file) lives in dag-plan.js.

const isLiteral = (glob) => !glob.includes('*');

function matchers(subtasks) {
  return subtasks.map((subtask) => ({ id: subtask.id, patterns: subtask.files.map((glob) => globToRegex(glob)) }));
}

/**
 * Exclusive ownership. A file of the repository (or a literal path a subtask
 * declares, for files that do not exist yet) matched by two subtasks is a
 * conflict; one owner means the file belongs to that subtask.
 */
export function ownership(subtasks, known = []) {
  const literals = subtasks.flatMap((subtask) => subtask.files.filter(isLiteral));
  const universe = [...new Set([...known, ...literals])].sort();
  const compiled = matchers(subtasks);
  const owned = Object.fromEntries(subtasks.map((subtask) => [subtask.id, []]));
  const conflicts = [];
  for (const file of universe) {
    const owners = compiled.filter((entry) => entry.patterns.some((pattern) => pattern.test(file))).map((entry) => entry.id);
    if (owners.length > 1) conflicts.push({ file, subtasks: owners });
    else if (owners.length === 1) owned[owners[0]].push(file);
  }
  return { owned, conflicts };
}

// Breadth-first over import edges, remembering which start file reached each node.
function reachFrom(starts, deps) {
  const origin = new Map(starts.map((file) => [file, file]));
  const queue = [...starts];
  while (queue.length) {
    const node = queue.shift();
    for (const next of deps[node] ?? []) {
      if (origin.has(next)) continue;
      origin.set(next, origin.get(node));
      queue.push(next);
    }
  }
  return origin;
}

/** B depends on A when a file of B imports (directly or not) a file of A. */
export function inferredEdges(owned, deps = {}) {
  const owner = new Map(Object.entries(owned).flatMap(([id, files]) => files.map((file) => [file, id])));
  const edges = [];
  for (const [id, files] of Object.entries(owned)) {
    const seen = new Set();
    for (const [file, start] of reachFrom(files, deps)) {
      const target = owner.get(file);
      if (!target || target === id || seen.has(target)) continue;
      seen.add(target);
      edges.push({ from: id, to: target, via: `import ${start} → ${file}` });
    }
  }
  return edges;
}

function explicitEdges(subtasks, ids, problems) {
  const edges = [];
  for (const subtask of subtasks) {
    for (const dep of subtask.dependsOn ?? []) {
      if (ids.has(dep)) edges.push({ from: subtask.id, to: dep, via: 'explicit' });
      else problems.push(`${subtask.id}: dependsOn ${dep} não é subtarefa irmã`);
    }
  }
  return edges;
}

// One edge per pair; an explicit declaration wins over the inferred one.
function mergeEdges(explicit, inferred) {
  const byPair = new Map();
  for (const edge of [...explicit, ...inferred]) if (!byPair.has(`${edge.from}\0${edge.to}`)) byPair.set(`${edge.from}\0${edge.to}`, edge);
  return [...byPair.values()];
}

function adjacency(ids, edges) {
  const out = Object.fromEntries(ids.map((id) => [id, []]));
  for (const edge of edges) out[edge.from].push(edge);
  for (const id of ids) out[id].sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  return out;
}

function cycleFrom(start, out, state, stack) {
  state.set(start, 'open');
  for (const edge of out[start]) {
    stack.push(edge);
    if (state.get(edge.to) === 'open') return stack.slice(stack.findIndex((item) => item.from === edge.to));
    if (!state.has(edge.to)) {
      const found = cycleFrom(edge.to, out, state, stack);
      if (found) return found;
    }
    stack.pop();
  }
  state.set(start, 'closed');
  return null;
}

/** The first dependency cycle (as its edges), or null. */
export function findCycle(ids, edges) {
  const out = adjacency(ids, edges);
  const state = new Map();
  for (const id of [...ids].sort()) {
    if (state.has(id)) continue;
    const found = cycleFrom(id, out, state, []);
    if (found) return found;
  }
  return null;
}

export function cycleMessage(cycle) {
  const chain = [...cycle.map((edge) => edge.from), cycle[0].from].join(' → ');
  return `decompose: ciclo de dependências: ${chain} (${cycle.map((edge) => `${edge.from} → ${edge.to}: ${edge.via}`).join('; ')})`;
}

/** Topological levels (Kahn): each level depends only on earlier ones. */
export function topoLevels(ids, edges) {
  const pending = new Map(ids.map((id) => [id, new Set(edges.filter((edge) => edge.from === id).map((edge) => edge.to))]));
  const levels = [];
  while (pending.size) {
    const level = [...pending.keys()].filter((id) => pending.get(id).size === 0).sort();
    if (!level.length) throw new Error('decompose: ciclo de dependências');
    for (const id of level) pending.delete(id);
    for (const deps of pending.values()) for (const id of level) deps.delete(id);
    levels.push(level);
  }
  return levels;
}

/** Waves: each level cut into chunks no wider than the capacity. */
export function waves(levels, width) {
  const size = Math.max(1, Math.floor(width) || 1);
  const result = [];
  for (const level of levels) for (let index = 0; index < level.length; index += size) result.push(level.slice(index, index + size));
  return result;
}

function shape(subtask, edges, owned) {
  const mine = edges.filter((edge) => edge.from === subtask.id).sort((a, b) => (a.to < b.to ? -1 : 1));
  return {
    id: subtask.id, title: subtask.title, files: subtask.files, ownedFiles: (owned[subtask.id] ?? []).length,
    dependsOn: mine.map((edge) => edge.to), edges: mine.map((edge) => ({ to: edge.to, via: edge.via })),
    acceptance: subtask.acceptance ?? []
  };
}

/**
 * The DAG. Throws on a cycle (explicit or inferred). Conflicts, unknown
 * dependencies and subtasks without files leave it `blocked`, with no waves.
 */
export function buildDag(subtasks, { known = [], deps = {}, width = 1 } = {}) {
  const problems = subtasks.filter((subtask) => !subtask.files?.length).map((subtask) => `${subtask.id}: subtarefa sem files (globs que ela possui)`);
  const usable = subtasks.map((subtask) => ({ ...subtask, files: subtask.files ?? [] }));
  const ids = new Set(usable.map((subtask) => subtask.id));
  const { owned, conflicts } = ownership(usable, known);
  const edges = mergeEdges(explicitEdges(usable, ids, problems), inferredEdges(owned, deps));
  const cycle = findCycle([...ids], edges);
  if (cycle) throw new Error(cycleMessage(cycle));
  const blocked = conflicts.length > 0 || problems.length > 0;
  return {
    status: blocked ? 'blocked' : 'ready',
    subtasks: usable.map((subtask) => shape(subtask, edges, owned)),
    conflicts, problems,
    waves: blocked ? [] : waves(topoLevels([...ids], edges), width)
  };
}
