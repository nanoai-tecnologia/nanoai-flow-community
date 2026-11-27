import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { listFiles, readText } from './fs.js';
import { extractImports, extractExports, supportsImports } from './analyzers/imports.js';
import { extractSymbols } from './analyzers/symbols.js';

// Import graph (spec 006 front 3), persisted in `.nano/cache/graph.json`
// (outside git). Incremental: a node whose size and mtime did not change is
// reused without reading the file; a changed one is hashed and parsed again
// only when the hash moved. Edges are resolved in memory on every load, because
// a new file can turn a dangling import into an edge.

const VERSION = 1;
// Spec 007 C4: nodes also carry `sym` (symbols, named imports, references).
// The format stays additive (`version` 1); a graph written before C4 has no
// `symbols` mark and is read again in full once.
const SYMBOLS = 1;
export const graphFile = (root) => path.join(root, '.nano', 'cache', 'graph.json');
const posix = (value) => value.split(path.sep).join('/');
const JS_EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'];

export function isTestFile(rel) {
  return /(^|\/)(tests?|__tests__|spec)\//.test(rel) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel)
    || /_test\.(go|py)$/.test(rel) || /(^|\/)test_[^/]+\.py$/.test(rel) || /Tests?\.java$/.test(rel);
}

async function readGraph(root) {
  try {
    const parsed = JSON.parse(await readText(graphFile(root)));
    return parsed?.version === VERSION && parsed.symbols === SYMBOLS && parsed.nodes && typeof parsed.nodes === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function parseNode(root, rel, stat, previous) {
  const text = await readText(path.join(root, rel));
  const hash = createHash('sha1').update(text).digest('hex');
  if (previous?.hash === hash) return { ...previous, size: stat.size, mtimeMs: stat.mtimeMs };
  const node = { hash, size: stat.size, mtimeMs: stat.mtimeMs, imports: extractImports(rel, text), exports: extractExports(rel, text) };
  const sym = extractSymbols(rel, text);
  return sym ? { ...node, sym } : node;
}

// Stats in batches, not one await per file: on a slow disk (CI runner) the
// serial loop made the incremental refresh of 5,000 files take 3 s (RNF-04: < 1 s).
const STAT_BATCH = 128;

async function statAll(root, files) {
  const stats = [];
  for (let start = 0; start < files.length; start += STAT_BATCH) {
    stats.push(...await Promise.all(files.slice(start, start + STAT_BATCH).map((rel) => fs.stat(path.join(root, rel)).catch(() => null))));
  }
  return stats;
}

async function refreshNodes(root, previous) {
  const files = (await listFiles(root)).map((file) => posix(path.relative(root, file))).filter(supportsImports).sort();
  const stats = await statAll(root, files);
  const nodes = {};
  let reread = 0;
  for (const [index, rel] of files.entries()) {
    const stat = stats[index];
    if (!stat) continue;
    const old = previous?.nodes?.[rel];
    if (old && old.size === stat.size && old.mtimeMs === stat.mtimeMs) {
      nodes[rel] = old;
      continue;
    }
    reread += 1;
    nodes[rel] = await parseNode(root, rel, stat, old);
  }
  return { nodes, reread };
}

async function goModule(root) {
  const text = await readText(path.join(root, 'go.mod'), '');
  return text.match(/^module\s+(\S+)/m)?.[1] ?? null;
}

function suffixIndex(names) {
  const index = new Map();
  for (const name of names) {
    const key = path.posix.basename(name).toLowerCase();
    index.set(key, [...(index.get(key) ?? []), name]);
  }
  return index;
}

function bySuffix(context, suffix) {
  const lower = suffix.toLowerCase();
  const candidates = context.index.get(path.posix.basename(lower)) ?? [];
  return candidates.filter((name) => name.toLowerCase() === lower || name.toLowerCase().endsWith(`/${lower}`));
}

function relativeCandidates(base, spec) {
  const target = path.posix.normalize(path.posix.join(base, spec));
  const swapped = /\.js$/.test(target) ? [target.replace(/\.js$/, '.ts'), target.replace(/\.js$/, '.tsx')] : [];
  return [target, ...swapped, ...JS_EXTENSIONS.map((ext) => `${target}${ext}`), ...JS_EXTENSIONS.map((ext) => `${target}/index${ext}`)];
}

function pythonCandidates(rel, spec, context) {
  const dots = spec.match(/^\.*/)[0].length;
  const module = spec.slice(dots).replace(/\./g, '/');
  if (!dots) return module ? [`${module}.py`, `${module}/__init__.py`].flatMap((suffix) => bySuffix(context, suffix)) : [];
  const base = path.posix.join(path.posix.dirname(rel), ...Array(dots - 1).fill('..'));
  const target = module ? path.posix.join(base, module) : path.posix.join(base, '__init__');
  return [`${target}.py`, `${target}/__init__.py`];
}

function classCandidates(spec, context) {
  const parts = spec.split('/');
  const full = bySuffix(context, spec);
  return full.length || parts.length < 3 ? full : bySuffix(context, parts.slice(1).join('/'));
}

function goCandidates(spec, context) {
  const dir = context.module && spec.startsWith(`${context.module}/`) ? spec.slice(context.module.length + 1) : null;
  return context.names.filter((name) => name.endsWith('.go') && (dir !== null ? path.posix.dirname(name) === dir : path.posix.dirname(name).endsWith(spec.split('/').slice(-1)[0])));
}

function refCandidates(spec, context) {
  const matches = bySuffix(context, spec);
  return matches.length === 1 ? matches : [];
}

function resolveSpec(rel, spec, context) {
  // A test file is never run by being named: `'tests/x.test.js'` in a string
  // (an expected path, a fixture list) is data, not a dependency. Real imports
  // of a test file still count, since importing it does run it.
  if (spec.startsWith('ref:')) return refCandidates(spec.slice(4), context).filter((name) => !isTestFile(name));
  if (spec.startsWith('py:')) return pythonCandidates(rel, spec.slice(3), context);
  if (spec.startsWith('class:')) return classCandidates(spec.slice(6), context);
  if (spec.startsWith('go:')) return goCandidates(spec.slice(3), context);
  return relativeCandidates(path.posix.dirname(rel), spec);
}

/** `(rel, spec) => files` over the known nodes: the resolver behind every edge. */
export function specResolver(nodes, module = null) {
  const names = Object.keys(nodes);
  const known = new Set(names);
  const context = { names, module, index: suffixIndex(names) };
  return (rel, spec) => resolveSpec(rel, spec, context).filter((name) => known.has(name)).slice(0, spec.startsWith('go:') ? undefined : 1);
}

function resolveEdges(nodes, module) {
  const names = Object.keys(nodes);
  const resolve = specResolver(nodes, module);
  const deps = {};
  for (const rel of names) {
    const targets = nodes[rel].imports.flatMap((spec) => resolve(rel, spec));
    deps[rel] = [...new Set(targets)].filter((name) => name !== rel).sort();
  }
  const dependents = Object.fromEntries(names.map((rel) => [rel, []]));
  for (const rel of names) for (const target of deps[rel]) dependents[target].push(rel);
  return { deps, dependents };
}

/** Loads the graph, refreshing changed files. `reread` = files read from disk. */
export async function loadGraph(root) {
  const previous = await readGraph(root);
  const { nodes, reread } = await refreshNodes(root, previous);
  const changed = reread > 0 || !previous || Object.keys(previous.nodes).length !== Object.keys(nodes).length;
  if (changed) {
    await fs.mkdir(path.dirname(graphFile(root)), { recursive: true }).catch(() => {});
    await fs.writeFile(graphFile(root), JSON.stringify({ version: VERSION, symbols: SYMBOLS, nodes })).catch(() => {});
  }
  return { nodes, reread, ...resolveEdges(nodes, await goModule(root)) };
}

// Breadth-first walk over `edges`; distance 0 = the start nodes.
export function walk(starts, edges, depth = Infinity) {
  const seen = new Map(starts.map((node) => [node, 0]));
  let frontier = [...starts];
  for (let level = 1; frontier.length && level <= depth; level += 1) {
    const next = [];
    for (const node of frontier) {
      for (const neighbour of edges[node] ?? []) {
        if (seen.has(neighbour)) continue;
        seen.set(neighbour, level);
        next.push(neighbour);
      }
    }
    frontier = next;
  }
  return seen;
}

/** Test files that reach any of `files` through imports (the files included). */
export function testsReaching(graph, files, depth = Infinity) {
  return [...walk(files.filter((file) => graph.nodes[file]), graph.dependents, depth).keys()].filter(isTestFile).sort();
}

// Tests ranked by how SPECIFIC they are to `files`: weight 1 starts at each
// file and every node splits what it got among its dependents, level by level.
// A test reached through a hub that everything imports gets a crumb; one that
// imports the file (or a narrow module over it) gets a large share. This is
// the order the `start` map shows when it has to cut the list.
export function rankedTestsReaching(graph, files) {
  const starts = files.filter((file) => graph.nodes[file]);
  const level = walk(starts, graph.dependents);
  const weight = new Map(starts.map((file) => [file, 1]));
  for (const node of [...level.keys()].sort((a, b) => level.get(a) - level.get(b) || (a < b ? -1 : 1))) {
    const next = (graph.dependents[node] ?? []).filter((parent) => level.get(parent) === level.get(node) + 1);
    for (const parent of next) weight.set(parent, (weight.get(parent) ?? 0) + (weight.get(node) ?? 0) / next.length);
  }
  return [...level.keys()].filter(isTestFile).sort((a, b) => (weight.get(b) ?? 0) - (weight.get(a) ?? 0) || (a < b ? -1 : 1));
}
