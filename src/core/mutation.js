import { JS } from './mutation-js.js';
import { PYTHON } from './mutation-python.js';

export { codeMask } from './mutation-js.js';

// Diff-restricted mutants (spec 007, B2, RF-B2-1, RF-B2-2). Pure functions:
// given a source file and the lines the issue changed, produce simple,
// deterministic mutants — flipped comparison, swapped boolean or logical
// operator, swapped arithmetic operator, dropped return value, negated `if`.
// A language (mutation-js.js, mutation-python.js) supplies its code mask,
// tokens and condition syntax; the operators below are shared. Strings and
// comments are never touched: the mask marks which characters are code.

const LANGUAGES = [JS, PYTHON];
export const languageOf = (file) => LANGUAGES.find((language) => language.files.test(file));
export const MUTABLE = { test: (file) => Boolean(languageOf(file)) };

const SHARED = {
  '==': ['!=', 'comparison'], '!=': ['==', 'comparison'], '<': ['>=', 'comparison'], '>': ['<=', 'comparison'], '<=': ['>', 'comparison'], '>=': ['<', 'comparison'],
  '+': ['-', 'arithmetic'], '-': ['+', 'arithmetic'], '*': ['/', 'arithmetic'], '/': ['*', 'arithmetic']
};
const BINARY = new Set(['+', '-', '*', '/']);

const mutant = (start, token, replacement, operator) => ({ start, end: start + token.length, original: token, replacement, operator });
const delta = (char) => ('([{'.includes(char) ? 1 : ')]}'.includes(char) ? -1 : 0);

// A sign is arithmetic only after an operand: the previous code character
// (comments skipped) matches `lang.operand` and is not the end of a word
// after which a sign is unary (`lang.unary`: `return -x` in Python).
function binaryContext(text, mask, index, lang) {
  let before = index - 1;
  while (before >= 0 && (!mask[before] || /\s/.test(text[before]))) before -= 1;
  return lang.operand.test(text[before] ?? '') && !lang.unary?.test(text.slice(Math.max(0, before - 10), before + 1));
}

function operatorMutants(text, mask, from, to, lang) {
  const found = [];
  for (let index = from; index < to; index += 1) {
    if (!mask[index]) continue;
    lang.token.lastIndex = index;
    const token = lang.token.exec(text)?.[0];
    if (!token) continue;
    const swap = Object.hasOwn(lang.swap, token) ? lang.swap[token] : SHARED[token];
    if (swap && (!BINARY.has(token) || binaryContext(text, mask, index, lang))) found.push(mutant(index, token, swap[0], swap[1]));
    index += token.length - 1;
  }
  return found;
}

// First code index in [start, to) where `stop` holds at bracket depth 0; `to`
// when none does, -1 when a bracket closes first or is still open at `to`.
function scanTo(text, mask, start, to, stop) {
  let depth = 0;
  for (let index = start; index < to; index += 1) {
    if (!mask[index]) continue;
    if (depth === 0 && stop(text, index)) return index;
    depth += delta(text[index]);
    if (depth < 0) return -1;
  }
  return depth === 0 ? to : -1;
}

// `return <expr>` whose expression ends on the same line (at a language stop
// or at the end of the line) becomes `return undefined` / `return None`.
function returnMutant(text, mask, from, to, lang) {
  const match = /\breturn\s+/.exec(text.slice(from, to));
  if (!match || !mask[from + match.index]) return [];
  const start = from + match.index + match[0].length;
  const end = scanTo(text, mask, start, to, (source, index) => lang.stops.includes(source[index]));
  const expression = end === -1 ? '' : text.slice(start, end).trimEnd();
  if (!expression || expression === lang.none) return [];
  return [mutant(start, expression, lang.none, 'return-value')];
}

// The condition of an `if` that closes on the same line, negated.
function negateMutant(text, mask, from, to, lang) {
  const match = lang.head.exec(text.slice(from, to));
  if (!match || !mask[from + match.index]) return [];
  const start = from + match.index + match[0].length;
  const end = scanTo(text, mask, start, to, lang.ends);
  const condition = end === -1 || end === to ? '' : text.slice(start, end);
  if (!condition.trim()) return [];
  return [{ start, end, original: condition, replacement: lang.negate(condition), operator: 'negate-condition' }];
}

function lineStarts(text) {
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  return starts;
}

function lineMutants(text, mask, from, to, lang) {
  if (lang.skip.test(text.slice(from, to))) return [];
  return [...operatorMutants(text, mask, from, to, lang), ...returnMutant(text, mask, from, to, lang), ...negateMutant(text, mask, from, to, lang)];
}

/** Mutants of `file` on `lines` (1-based), in file order. Each one says how to apply itself. */
export function mutantsFor(file, text, lines) {
  const lang = languageOf(file);
  if (!lang) return [];
  const mask = lang.mask(text);
  const starts = lineStarts(text);
  const out = [];
  for (const line of [...lines].sort((a, b) => a - b)) {
    const from = starts[line - 1];
    if (from === undefined) continue;
    const to = line < starts.length ? starts[line] - 1 : text.length;
    for (const item of lineMutants(text, mask, from, to, lang).sort((a, b) => a.start - b.start)) out.push({ file, line, column: item.start - from + 1, ...item });
  }
  return out;
}

export const applyMutant = (text, item) => `${text.slice(0, item.start)}${item.replacement}${text.slice(item.end)}`;

/** At most `max` mutants, round-robin over (file, line): spread before going deep. */
export function selectMutants(mutants, max) {
  const groups = new Map();
  for (const item of mutants) {
    const key = `${item.file}\0${String(item.line).padStart(9, '0')}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const ordered = [...groups.keys()].sort().map((key) => groups.get(key));
  const picked = [];
  for (let round = 0; picked.length < max && ordered.some((group) => group.length > round); round += 1) {
    for (const group of ordered) if (group[round] && picked.length < max) picked.push(group[round]);
  }
  return picked;
}
