import path from 'node:path';
import { readText } from './fs.js';
import { specResolver, testsReaching, isTestFile, walk } from './graph.js';
import { decode } from './analyzers/symbol-common.js';
import { supportsSymbols, localView } from './analyzers/symbols.js';

// Symbol-level queries over the import graph (spec 007, C4): `symbols`,
// `callers` and `impact <file>#<symbol>`. Lexical, never complete: every
// answer says `precision: "lexical"` and, when the analyzer cannot see a use
// (dynamic import, path literal, namespace passed around, eval, unsupported
// language), a `fallback` with the reasons and the files to read (RF-C4-8).

const LIMIT = 50;
export const PRECISION = 'lexical';
// Doubts whose file may run the symbol unseen: impact reaches their tests too.
const QUIET = new Set(['wildcard-reexport']);

export function splitSymbol(target) {
  const at = typeof target === 'string' ? target.lastIndexOf('#') : -1;
  return at > 0 ? { file: target.slice(0, at), symbol: target.slice(at + 1) } : { file: target, symbol: null };
}

function doubt(state, reason, file) {
  state.reasons.add(reason);
  if (!file) return;
  state.read.add(file);
  if (!QUIET.has(reason)) state.reach.add(file);
}

export function fallbackOf(state) {
  if (!state.reasons.size) return undefined;
  const files = [...state.read].sort();
  return { reasons: [...state.reasons].sort(), files: files.slice(0, LIMIT), ...(files.length > LIMIT ? { omitted: files.length - LIMIT } : {}) };
}

function newState(graph) {
  // A Go import resolves to every file of the package.
  const resolve = specResolver(graph.nodes, graph.module);
  const memo = new Map();
  const resolveOnce = (rel, spec) => {
    const key = `${rel}\0${spec}`;
    if (!memo.has(key)) memo.set(key, resolve(rel, spec));
    return memo.get(key);
  };
  return { graph, resolve: resolveOnce, callers: new Map(), reexports: new Set(), seen: new Set(), reasons: new Set(), read: new Set(), reach: new Set() };
}

function relationTo(state, dependent, target) {
  const record = decode(state.graph.nodes[dependent].sym);
  const hits = (spec) => state.resolve(dependent, spec).includes(target);
  return {
    bindings: record.bindings.filter((item) => hits(item.spec)),
    reexports: record.reexports.filter((item) => hits(item.spec)),
    unsure: record.unsure.filter((item) => item.spec && hits(item.spec)),
    imports: state.graph.nodes[dependent].imports.filter((spec) => !spec.startsWith('ref:') && hits(spec))
  };
}

function addCaller(state, file, use) {
  const lines = state.callers.get(file) ?? new Set();
  for (const line of use.lines) lines.add(line);
  state.callers.set(file, lines);
  if (use.more) state.more.set(file, (state.more.get(file) ?? 0) + use.more);
}

// A wildcard re-export forwards the name unless the facade declares its own.
function forward(state, facade, item, name) {
  if (item.imported !== '*') return walkName(state, facade, item.exported);
  const own = decode(state.graph.nodes[facade].sym).exports.some((symbol) => symbol.names.includes(name));
  if (own) return undefined;
  doubt(state, 'wildcard-reexport', facade);
  return walkName(state, facade, name);
}

function classify(state, dependent, file, name) {
  const relation = relationTo(state, dependent, file);
  for (const use of relation.bindings.filter((item) => item.imported === name)) addCaller(state, dependent, use);
  for (const item of relation.reexports.filter((entry) => entry.imported === name || entry.imported === '*')) {
    state.reexports.add(dependent);
    forward(state, dependent, item, name);
  }
  for (const item of relation.unsure) doubt(state, item.reason, dependent);
  if (state.defaultExpression.has(file) && relation.bindings.some((item) => item.imported === 'default')) doubt(state, 'default-expression', dependent);
  const related = relation.bindings.length + relation.reexports.length + relation.unsure.length + relation.imports.length;
  if (!related) doubt(state, 'path-literal', dependent);
}

function walkName(state, file, name) {
  const key = `${file}#${name}`;
  if (state.seen.has(key)) return undefined;
  state.seen.add(key);
  if (decode(state.graph.nodes[file]?.sym).unsure.some((item) => item.reason === 'default-expression')) state.defaultExpression.add(file);
  for (const dependent of state.graph.dependents[file] ?? []) {
    if (!supportsSymbols(dependent)) doubt(state, 'unsupported-language', dependent);
    else classify(state, dependent, file, name);
  }
  return undefined;
}

/** Files that use any of `names` exported by `file` (re-exports followed). */
export function callersOf(graph, file, names) {
  const state = { ...newState(graph), more: new Map(), defaultExpression: new Set() };
  for (const name of names) walkName(state, file, name);
  return state;
}

function callerList(state) {
  const list = [...state.callers].map(([file, lines]) => ({ file, lines: [...lines].sort((a, b) => a - b), ...(state.more.get(file) ? { more: state.more.get(file) } : {}) }));
  return list.sort((a, b) => (a.file < b.file ? -1 : 1));
}

async function viewOf(root, file) {
  const text = await readText(path.join(root, file), null);
  return text === null ? null : localView(file, text);
}

function findSymbol(view, name) {
  return view.symbols.find((symbol) => symbol[0] === name) ?? view.symbols.find((symbol) => symbol[4].includes(name) || symbol[0].endsWith(`.${name}`)) ?? null;
}

// Unsupported language, file outside the graph or unknown symbol: the answer is the file fallback.
function blind(graph, query, file, symbol, reason) {
  const state = newState(graph);
  doubt(state, reason, file);
  for (const dependent of graph.dependents[file] ?? []) doubt(state, reason, dependent);
  return { query, target: file, symbol, precision: PRECISION, supported: supportsSymbols(file), found: false, fallback: fallbackOf(state), state };
}

/**
 * Resolves `file#symbol` and walks its callers. `found: false` = answer from the
 * file fallback only. `closure` (impact) widens the walk to the symbols of the
 * same file whose body uses it.
 */
export async function symbolWalk(root, graph, query, file, symbol, options = {}) {
  if (!graph.nodes[file]) return blind(graph, query, file, symbol, 'outside-graph');
  if (!supportsSymbols(file)) return blind(graph, query, file, symbol, 'unsupported-language');
  const view = await viewOf(root, file);
  const declared = view && findSymbol(view, symbol);
  const reexported = decode(graph.nodes[file].sym).reexports.some((item) => item.exported === symbol || item.imported === '*');
  if (!declared && !reexported) return blind(graph, query, file, symbol, 'symbol-not-found');
  const group = declared && options.closure ? closure(view, declared) : [declared].filter(Boolean);
  // CommonJS: exported names are unknown; assume the declared name and say so.
  const commonjs = decode(graph.nodes[file].sym).unsure.some((item) => item.reason === 'commonjs-exports');
  const names = declared ? [...new Set(group.flatMap((item) => (commonjs && !item[4].length ? [item[0]] : item[4])))] : [symbol];
  const state = callersOf(graph, file, names);
  if (commonjs) doubt(state, 'commonjs-exports', file);
  if (declared && topLevelUse(view, group)) doubt(state, 'top-level-use', file);
  return { query, target: file, symbol, precision: PRECISION, supported: true, found: true, view, declared, group, state };
}

// `symbol` is the smallest one holding `line`: a member's body is not its class's.
const holds = (view, symbol, line) => line >= symbol[2] && line <= symbol[3] && !view.symbols.some((other) => other[3] - other[2] < symbol[3] - symbol[2] && line >= other[2] && line <= other[3]);

/** Symbols of `view` whose body (transitively) uses `start`. */
export function closure(view, start) {
  const names = new Set([start[0]]);
  for (let grew = true; grew;) {
    grew = false;
    for (const symbol of view.symbols) {
      if (names.has(symbol[0])) continue;
      if (![...names].some((name) => view.refs(name).some((line) => holds(view, symbol, line)))) continue;
      names.add(symbol[0]);
      grew = true;
    }
  }
  return view.symbols.filter((symbol) => names.has(symbol[0]));
}

/** True when a symbol of `group` is used by module-level code (runs at import). */
export function topLevelUse(view, group) {
  const inside = (line) => view.symbols.some((symbol) => line >= symbol[2] && line <= symbol[3]);
  return group.some((symbol) => view.refs(symbol[0]).some((line) => !inside(line)));
}

export async function callersQuery(root, graph, file, symbol) {
  const walked = await symbolWalk(root, graph, 'callers', file, symbol);
  if (!walked.found) return withoutState(walked);
  const { declared, view, state } = walked;
  const own = declared ? view.refs(declared[0]).filter((line) => line < declared[2] || line > declared[3]) : [];
  const callers = callerList(state);
  return { query: 'callers', target: file, symbol, precision: PRECISION, supported: true, found: true, callers: callers.slice(0, LIMIT), omitted: Math.max(0, callers.length - LIMIT), internal: own, reexports: [...state.reexports].sort(), fallback: fallbackOf(state), stale: false };
}

export async function symbolImpact(root, graph, file, symbol) {
  const walked = await symbolWalk(root, graph, 'impact', file, symbol, { closure: true });
  const state = walked.state;
  const starts = [...state.callers.keys(), ...state.reach, ...(isTestFile(file) ? [file] : [])];
  // Past the bound, the tests closest to the callers stay (as in file impact).
  const reached = walk([...new Set(starts)], graph.dependents);
  const tests = [...reached.keys()].filter(isTestFile).sort((a, b) => reached.get(a) - reached.get(b) || (a < b ? -1 : 1));
  const symbols = (walked.group ?? []).map((item) => item[0]);
  return { query: 'impact', target: file, symbol, precision: PRECISION, supported: walked.supported, found: walked.found, symbols, callers: [...state.callers.keys()].sort().slice(0, LIMIT), tests: tests.slice(0, LIMIT).sort(), omitted: Math.max(0, tests.length - LIMIT), fileTests: testsReaching(graph, [file]).length, fallback: fallbackOf(state), stale: false };
}

function withoutState(result) {
  const { state: _state, ...rest } = result;
  return { ...rest, stale: false };
}

function importsOf(state, file, bindings) {
  const groups = new Map();
  for (const item of bindings) {
    const from = state.resolve(file, item.spec)[0] ?? item.spec;
    groups.set(from, new Set([...(groups.get(from) ?? []), item.imported]));
  }
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1)).map(([from, names]) => ({ from, names: [...names].sort() }));
}

export async function symbolsQuery(root, graph, file) {
  const reason = !graph.nodes[file] ? 'outside-graph' : !supportsSymbols(file) ? 'unsupported-language' : null;
  const view = reason ? null : await viewOf(root, file);
  if (!view) return { ...withoutState(blind(graph, 'symbols', file, null, reason ?? 'outside-graph')), symbols: [] };
  const record = decode(graph.nodes[file].sym);
  const state = newState(graph);
  for (const item of record.unsure) doubt(state, item.reason, file);
  const symbols = view.symbols.map(([name, kind, line, end, names]) => ({ name, kind, line, end, exported: names }));
  return { query: 'symbols', target: file, precision: PRECISION, supported: true, symbols: symbols.slice(0, LIMIT), omitted: Math.max(0, symbols.length - LIMIT), imports: importsOf(state, file, record.bindings), fallback: fallbackOf(state), stale: false };
}
