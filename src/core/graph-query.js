import path from 'node:path';
import { loadGraph, isTestFile, walk, rankedTestsReaching } from './graph.js';
import { readProject } from './config.js';
import { changedFiles } from './affected.js';
import { hiddenDir, isHiddenPath } from './hidden-dir.js';
import { splitSymbol, symbolsQuery, callersQuery, symbolImpact } from './graph-symbols.js';

// Graph queries (spec 006, RF-17, RF-20b): `deps`, `dependents`, `impact` and
// `map`. Output is compact and bounded (50 items + count of the rest). Spec
// 007 C4 adds the symbol level: `symbols <file>`, `callers <file>#<symbol>`
// and `impact <file>#<symbol>` (graph-symbols.js).

const LIMIT = 50;
const CHARS_PER_TOKEN = 3.2;

function bounded(list, limit = LIMIT) {
  return { items: list.slice(0, limit), omitted: Math.max(0, list.length - limit) };
}

export function normalizeTarget(root, target) {
  if (typeof target !== 'string' || !target.trim()) throw new Error('graph: alvo obrigatório (arquivo relativo ou "diff")');
  const absolute = path.resolve(root, target);
  const rel = path.relative(root, absolute);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`graph: alvo fora do repositório: ${target}`);
  return rel.split(path.sep).join('/');
}

function levels(reached) {
  const byLevel = [];
  for (const [node, level] of reached) if (level > 0) (byLevel[level - 1] ??= []).push(node);
  return byLevel.map((items) => items.sort());
}

// Tests shown by `impact`, alphabetical. When the list has to be cut, the ones
// kept are the most specific to the targets (graph rank), not the first names
// in the alphabet: a direct test of a hub file must not fall off the list just
// because other tests were added before it in name order.
async function impact(root, graph, request) {
  const depth = Number.isInteger(request.depth) && request.depth > 0 ? request.depth : 5;
  const targets = request.target === 'diff' ? (await changedFiles(root, request.base)) ?? [] : [normalizeTarget(root, request.target)];
  const reached = walk(targets.filter((file) => graph.nodes[file]), graph.dependents, depth);
  // Past the bound, the closest tests stay (then listed by path): a far test
  // must not push out one that imports the target directly.
  const reaching = [...reached.keys()].filter(isTestFile).sort((a, b) => reached.get(a) - reached.get(b) || (a < b ? -1 : 1));
  const tests = { items: reaching.slice(0, LIMIT).sort(), omitted: Math.max(0, reaching.length - LIMIT) };
  const tree = levels(reached).map((items) => bounded(items, 20));
  return { query: 'impact', target: request.target, depth, nodes: reached.size, tests: tests.items, omitted: tests.omitted, levels: tree, outside: targets.filter((file) => !graph.nodes[file]), stale: false };
}

function direct(root, graph, request, edges) {
  const target = normalizeTarget(root, request.target);
  const list = bounded(edges[target] ?? []);
  return { query: request.query, target, inGraph: Boolean(graph.nodes[target]), files: list.items, omitted: list.omitted, stale: false };
}

// PageRank over import edges: a file imported by central files is central.
// Fixed iterations and sorted ties keep the map deterministic.
export function rank(graph, iterations = 20) {
  const names = Object.keys(graph.nodes).filter((name) => !isTestFile(name)).sort();
  const known = new Set(names);
  let score = Object.fromEntries(names.map((name) => [name, 1 / Math.max(1, names.length)]));
  for (let step = 0; step < iterations; step += 1) {
    const next = Object.fromEntries(names.map((name) => [name, 0.15 / Math.max(1, names.length)]));
    for (const name of names) {
      const targets = graph.deps[name].filter((target) => known.has(target));
      for (const target of targets) next[target] += (0.85 * score[name]) / targets.length;
    }
    score = next;
  }
  return names.sort((a, b) => score[b] - score[a] || (a < b ? -1 : 1));
}

export function repoMap(graph, budgetTokens = 1000) {
  const lines = [];
  let chars = 0;
  const ranked = rank(graph);
  for (const name of ranked) {
    const exports = graph.nodes[name].exports ?? [];
    const line = exports.length ? `${name}: ${exports.join(', ')}` : name;
    if ((chars + line.length + 1) / CHARS_PER_TOKEN > budgetTokens) break;
    lines.push(line);
    chars += line.length + 1;
  }
  return { query: 'map', budgetTokens, tokens: Math.ceil(chars / CHARS_PER_TOKEN), lines, omitted: ranked.length - lines.length, stale: false };
}

// Symbol level (spec 007, RF-C4-5); null = a file-level query.
async function symbolQuery(root, graph, request) {
  if (!['symbols', 'callers', 'impact'].includes(request.query)) return null;
  const { file, symbol } = splitSymbol(request.target);
  if (request.query === 'impact' && !symbol) return null;
  const target = normalizeTarget(root, file);
  if (request.query === 'symbols') return symbolsQuery(root, graph, target);
  if (!symbol) throw new Error('graph: callers exige alvo arquivo#símbolo (ex.: src/a.js#run)');
  return request.query === 'callers' ? callersQuery(root, graph, target, symbol) : symbolImpact(root, graph, target, symbol);
}

export async function graphQuery(root, request = {}, options = {}) {
  const graph = await loadGraph(root);
  const symbolic = await symbolQuery(root, graph, request);
  if (symbolic) return { graph: symbolic };
  if (request.query === 'deps') return { graph: direct(root, graph, request, graph.deps) };
  if (request.query === 'dependents') return { graph: direct(root, graph, request, graph.dependents) };
  if (request.query === 'impact') return { graph: await impact(root, graph, request) };
  if (request.query === 'map') {
    const configured = (await readProject(root).catch(() => null))?.graph?.map_budget_tokens;
    return { graph: repoMap(graph, request.budget ?? options.budget ?? (typeof configured === 'number' ? configured : 1000)) };
  }
  throw new Error(`graph: consulta inválida: ${request.query}. Use deps, dependents, impact, map, symbols ou callers`);
}

const fallbackLines = (fallback) => (fallback ? [`incerto (${fallback.reasons.join(', ')}); leia:`, ...fallback.files.map((file) => `  ${file}`)] : []);

/** Text form of the symbol answers (CLI without --json). */
function renderSymbolGraph(graph) {
  const head = `${graph.query} ${graph.target}${graph.symbol ? `#${graph.symbol}` : ''} (precisão ${graph.precision})`;
  if (graph.query === 'symbols') return [head, ...graph.symbols.map((item) => `  ${item.name} ${item.kind} ${item.line}-${item.end}${item.exported.length ? ` exporta ${item.exported.join(', ')}` : ''}`), ...fallbackLines(graph.fallback)].join('\n');
  if (graph.query === 'callers') return [head, ...(graph.callers ?? []).map((item) => `  ${item.file}: ${item.lines.join(', ')}`), ...fallbackLines(graph.fallback)].join('\n');
  return [head, `símbolos: ${(graph.symbols ?? []).join(', ')}`, `testes alcançados (${graph.tests.length} de ${graph.fileTests} do arquivo):`, ...graph.tests.map((test) => `  ${test}`), ...fallbackLines(graph.fallback)].join('\n');
}

export function renderGraph(result) {
  const graph = result.graph;
  if (graph.precision) return renderSymbolGraph(graph);
  if (graph.query === 'map') return [`mapa (${graph.tokens}/${graph.budgetTokens} tokens)`, ...graph.lines].join('\n');
  if (graph.query !== 'impact') return [`${graph.query} ${graph.target}${graph.inGraph ? '' : ' (fora do grafo)'}`, ...graph.files.map((file) => `  ${file}`)].join('\n');
  const tree = graph.levels.flatMap((level, index) => level.items.map((file) => `${'  '.repeat(index + 1)}${file}`));
  return [`impact ${graph.target} (${graph.nodes} nós, profundidade ${graph.depth})`, ...tree, 'testes alcançados:', ...graph.tests.map((test) => `  ${test}`)].join('\n');
}

// Paths an issue says it will touch: declared `files`, the files of its
// change requests and backticked paths in the title or criteria.
export function issueFiles(issue) {
  const prose = [issue.title, ...(issue.acceptanceCriteria ?? []).map((item) => item.text)].join('\n');
  const cited = [...prose.matchAll(/`([^`\s]+\/[^`\s]+)`/g)].map((match) => match[1]);
  const fromRequests = (issue.changeRequests ?? []).flatMap((request) => request.files ?? []);
  return [...new Set([...(issue.files ?? []), ...fromRequests, ...cited].map(String))];
}

/** Tests that cover `files` (spec 006 RF-20a): up to 20 plus the count of the rest. */
export async function codeTestMap(root, files, options = {}) {
  try {
    const graph = options.graph ?? await loadGraph(root);
    const known = files.map((file) => file.replace(/\\/g, '/').replace(/^\.\//, '')).filter((file) => graph.nodes[file]);
    if (!known.length) return { testsReason: 'nenhum arquivo da issue está no grafo de imports; declare files na issue' };
    // Spec 007 RF-B3-3: hidden acceptance checks are never named to the agent.
    const hidden = await hiddenDir(root);
    const tests = rankedTestsReaching(graph, known).filter((test) => !isHiddenPath(test, hidden));
    return { tests: tests.slice(0, 20), testsOmitted: Math.max(0, tests.length - 20) };
  } catch (error) {
    return { testsReason: `grafo indisponível: ${error.message}` };
  }
}

export function testMapProtocol(tests) {
  return tests?.length ? `\n\nEstes testes cobrem o que você vai mexer (rode antes e depois):\n${tests.map((test) => `- ${test}`).join('\n')}` : '';
}

/** What `start` adds (spec 006 RF-20a): the map, and the protocol line when ready. */
export async function startTestMap(root, issue, ready, protocol, options = {}) {
  const map = await codeTestMap(root, issueFiles(issue), options);
  return { ...map, protocol: ready ? `${protocol}${testMapProtocol(map.tests)}` : protocol };
}
