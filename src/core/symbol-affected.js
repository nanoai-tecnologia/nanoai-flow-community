import path from 'node:path';
import { gitRun } from './git.js';
import { readText } from './fs.js';
import { readProject } from './config.js';
import { isTestFile, testsReaching } from './graph.js';
import { supportsSymbols, inclusiveEnd, rawSymbols, localView } from './analyzers/symbols.js';
import { enclosing } from './analyzers/symbol-common.js';
import { callersOf, fallbackOf } from './graph-symbols.js';
import { closure, topLevelUse } from './symbol-view.js';

// Symbol-level narrowing of `check --affected` (spec 007, RF-C4-9). Opt-in
// (`graph.symbol_affected: true` in .nano/project.yml, default false). A
// changed file is narrowed to the tests reaching the callers of the functions
// it changed only when every changed line sits inside a function body, its
// declarations and imports are the same on both sides, nothing at module level
// uses those functions and no dependent is uncertain. Any doubt keeps the
// file-level selection for THAT file. Only functions: a class or value body
// can run at import time (static fields, Python class attributes).

export async function symbolAffectedEnabled(root) {
  return (await readProject(root).catch(() => null))?.graph?.symbol_affected === true;
}

// `-a,0` = insertion after old line a: the half line sits between a and a+1.
function span(start, count) {
  const size = count === undefined ? 1 : Number(count);
  return size === 0 ? [start + 0.5] : Array.from({ length: size }, (_, index) => start + index);
}

export function parseHunks(diff) {
  return [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((match) => ({ old: span(Number(match[1]), match[2]), new: span(Number(match[3]), match[4]) }));
}

// Names, kinds, exports, imports and doubts, without line numbers.
function shape(raw) {
  const s = raw.s.map(([name, kind, , , names]) => [name, kind, [...names].sort()]).sort();
  const b = raw.b.map(([spec, imported, local]) => [spec, imported, local]).sort();
  const u = raw.u.map(([reason, spec]) => [reason, spec]).sort();
  return JSON.stringify({ s, b, r: [...raw.r].sort(), u });
}

function bodyOwners(symbols, lines, inclusive) {
  return lines.map((line) => enclosing(symbols, line, inclusive)).map((symbol) => (symbol?.[1] === 'function' ? symbol[0] : null));
}

/** Functions whose bodies hold every changed line, or the reason it is not so. */
export function touchedFunctions(file, before, after, hunks) {
  const old = rawSymbols(file, before);
  const now = rawSymbols(file, after);
  if (shape(old) !== shape(now)) return { reason: 'declarações ou imports mudaram' };
  if (!hunks.length) return { reason: 'diff sem trecho' };
  if (now.u.some(([reason]) => reason === 'commonjs-exports')) return { reason: 'exports CommonJS não analisados' };
  const inclusive = inclusiveEnd(file);
  const owners = hunks.flatMap((hunk) => [...bodyOwners(old.s, hunk.old, inclusive), ...bodyOwners(now.s, hunk.new, inclusive)]);
  if (owners.includes(null)) return { reason: 'mudança fora de corpo de função' };
  return { names: [...new Set(owners)].sort() };
}

function testsOfCallers(graph, file, view, names) {
  const group = [...new Map(names.flatMap((name) => closure(view, view.symbols.find((symbol) => symbol[0] === name))).map((symbol) => [symbol[0], symbol])).values()];
  if (topLevelUse(view, group)) return { reason: 'função usada em código de topo' };
  const state = callersOf(graph, file, [...new Set(group.flatMap((symbol) => symbol[4]))]);
  if (state.reach.size) return { reason: `dependente incerto (${fallbackOf(state).reasons.join(', ')})` };
  return { tests: testsReaching(graph, [...state.callers.keys()]), functions: names };
}

async function narrowFile(root, graph, file, base) {
  if (isTestFile(file)) return { reason: 'arquivo de teste' };
  if (!supportsSymbols(file)) return { reason: 'linguagem sem análise de símbolos' };
  const old = await gitRun(root, ['show', `${base}:${file}`]);
  if (!old.ok) return { reason: 'arquivo novo' };
  const text = await readText(path.join(root, file), null);
  const diff = await gitRun(root, ['diff', '-U0', base, '--', file]);
  if (text === null || !diff.ok) return { reason: 'diff indisponível' };
  const touched = touchedFunctions(file, old.stdout, text, parseHunks(diff.stdout));
  return touched.reason ? touched : testsOfCallers(graph, file, localView(file, text), touched.names);
}

/** The file-level affected plan narrowed per file; `symbol` says what and why. */
export async function narrowPlan(root, plan, relevant) {
  const tests = new Set();
  const narrowed = [];
  const fallback = [];
  for (const file of relevant) {
    const result = await narrowFile(root, plan.graph, file, plan.base).catch((error) => ({ reason: `erro: ${error.message}` }));
    if (result.tests) narrowed.push({ file, functions: result.functions });
    else fallback.push({ file, reason: result.reason });
    for (const test of result.tests ?? testsReaching(plan.graph, [file])) tests.add(test);
  }
  return { ...plan, tests: [...tests].sort(), symbol: { narrowed, fallback } };
}
