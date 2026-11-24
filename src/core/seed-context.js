import path from 'node:path';
import { promises as fs } from 'node:fs';
import { loadGraph, isTestFile, walk, rankedTestsReaching } from './graph.js';
import { rank, issueFiles } from './graph-query.js';
import { readProject } from './config.js';
import { hiddenDir, isHiddenPath } from './hidden-dir.js';

// Seed context of `start` (spec 007, RF-B4-1..RF-B4-4). Agents often never
// open the right file (Agent Retrieval Bench, 2607.24882) and whole files beat
// compressed snippets (2610.21073), so `start` hands over a ranked list of
// whole candidate files that fits a token budget (bytes / 4). Paths, sizes and
// reasons only: the agent reads the files itself. No embeddings — the import
// graph (spec 006) and the code→test map decide the order.

export const SEED_BUDGET_TOKENS = 8000;
const BYTES_PER_TOKEN = 4;
const PROBABLE_MAX = 3;
const FIRST_TESTS = 3;
const POOL_MAX = 60;
const OMITTED_MAX = 20;
const STOP = new Set(['para', 'com', 'sem', 'que', 'uma', 'como', 'deve', 'ajuste', 'issue', 'with', 'from', 'that', 'this', 'should', 'index', 'test', 'tests']);
export const SEED_ORDER = [
  'declarados pela issue (ou até 3 prováveis pelo caminho)',
  'até 3 testes que cobrem os declarados',
  'vizinhos diretos no grafo de imports, por PageRank',
  'demais testes que cobrem',
  'vizinhos de 2º grau, por PageRank'
];

const clean = (file) => String(file).replace(/\\/g, '/').replace(/^\.\//, '');
const tokensOf = (bytes) => Math.ceil(bytes / BYTES_PER_TOKEN);
const plain = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function sizeOf(root, graph, rel) {
  if (Number.isFinite(graph.nodes[rel]?.size)) return graph.nodes[rel].size;
  const stat = await fs.stat(path.join(root, rel)).catch(() => null);
  return stat?.isFile() ? stat.size : null;
}

function pathWords(rel) {
  return new Set(rel.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4));
}

// Without declared files: up to 3 graph files whose path repeats words of the
// title and criteria, most matches first, then PageRank.
function probableFiles(issue, order, allowed) {
  const prose = [issue.title, ...(issue.acceptanceCriteria ?? []).map((item) => item.text)].join(' ');
  const wanted = new Set(plain(prose).split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !STOP.has(word)));
  if (!wanted.size) return [];
  const scored = order.filter(allowed).map((rel) => ({ rel, hits: [...pathWords(rel)].filter((word) => wanted.has(word)) }))
    .filter((item) => item.hits.length);
  // `order` is already PageRank order and sort is stable: ties keep it.
  scored.sort((a, b) => b.hits.length - a.hits.length);
  return scored.slice(0, PROBABLE_MAX).map((item) => ({ path: item.rel, group: 'provável', reason: `provável: caminho casa ${item.hits.sort().join(', ')}` }));
}

function neighbours(graph, anchors, order, allowed) {
  const known = anchors.filter((rel) => graph.nodes[rel]);
  const both = Object.fromEntries(Object.keys(graph.nodes).map((rel) => [rel, [...(graph.deps[rel] ?? []), ...(graph.dependents[rel] ?? [])]]));
  const reached = walk(known, both, 2);
  const ranks = new Map(order.map((rel, index) => [rel, index]));
  const position = (rel) => ranks.get(rel) ?? order.length;
  const byLevel = (level) => [...reached.entries()].filter(([rel, depth]) => depth === level && !isTestFile(rel) && allowed(rel)).map(([rel]) => rel)
    .sort((a, b) => position(a) - position(b) || (a < b ? -1 : 1));
  return [byLevel(1), byLevel(2)];
}

function viaOf(graph, rel, anchors) {
  const anchor = anchors.find((item) => (graph.deps[item] ?? []).includes(rel) || (graph.dependents[item] ?? []).includes(rel));
  if (!anchor) return 'vizinho de 2º grau no grafo';
  return (graph.deps[anchor] ?? []).includes(rel) ? `importado por ${anchor}` : `importa ${anchor}`;
}

async function candidates(root, issue, graph, hidden) {
  const allowed = (rel) => !isHiddenPath(rel, hidden);
  const order = rank(graph);
  const declared = [];
  for (const rel of issueFiles(issue).map(clean).filter(allowed)) {
    if (!declared.some((item) => item.path === rel) && (await sizeOf(root, graph, rel)) !== null) declared.push({ path: rel, group: 'declarado', reason: 'declarado na issue' });
  }
  const anchors = declared.length ? declared : probableFiles(issue, order, allowed);
  const roots = anchors.map((item) => item.path);
  const tests = rankedTestsReaching(graph, roots).filter(allowed).filter((rel) => !roots.includes(rel));
  const [first, second] = neighbours(graph, roots, order, allowed);
  const test = (rel) => ({ path: rel, group: 'teste', reason: 'teste que cobre os arquivos da issue' });
  const near = (group) => (rel) => ({ path: rel, group, reason: viaOf(graph, rel, roots) });
  return [...anchors, ...tests.slice(0, FIRST_TESTS).map(test), ...first.map(near('vizinho')), ...tests.slice(FIRST_TESTS).map(test), ...second.map(near('vizinho-2'))]
    .slice(0, POOL_MAX);
}

async function budgetOf(root, options) {
  if (Number.isFinite(options.budget) && options.budget > 0) return options.budget;
  const configured = (await readProject(root).catch(() => null))?.graph?.seed_budget_tokens;
  return typeof configured === 'number' && configured > 0 ? configured : SEED_BUDGET_TOKENS;
}

// Greedy over the ranked pool: what does not fit is skipped and a smaller file
// after it may still enter. Same tree, same input → same seed.
function pack(pool, budget) {
  const files = [];
  const omitted = [];
  let tokens = 0;
  for (const item of pool) {
    const cost = tokensOf(item.bytes);
    if (tokens + cost <= budget) {
      files.push(item);
      tokens += cost;
    } else omitted.push({ ...item, reason: `orçamento (${item.reason})` });
  }
  return { files, omitted, tokens };
}

/** `seed` of start: whole candidate files within the token budget. */
export async function seedContext(root, issue, options = {}) {
  const budgetTokens = await budgetOf(root, options);
  const graph = options.graph ?? await loadGraph(root).catch((error) => error);
  if (graph instanceof Error) return { budgetTokens, tokens: 0, files: [], omitted: [], reason: `grafo indisponível: ${graph.message}` };
  const pool = [];
  for (const item of await candidates(root, issue, graph, await hiddenDir(root))) pool.push({ ...item, bytes: await sizeOf(root, graph, item.path) ?? 0 });
  if (!pool.length) return { budgetTokens, tokens: 0, files: [], omitted: [], reason: 'sem arquivo declarado nem provável; declare files na issue' };
  const { files, omitted, tokens } = pack(pool, budgetTokens);
  return { budgetTokens, tokens, files, omitted: omitted.slice(0, OMITTED_MAX), ...(omitted.length > OMITTED_MAX ? { omittedMore: omitted.length - OMITTED_MAX } : {}), order: SEED_ORDER };
}
