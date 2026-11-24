// Diff-restricted mutants (spec 007, B2, RF-B2-1, RF-B2-2). Pure functions:
// given a JS/TS source and the lines the issue changed, produce simple,
// deterministic mutants — flipped comparison, swapped boolean or logical
// operator, swapped arithmetic operator, dropped return value, negated `if`.
// Strings, comments, template literals and regex literals are never touched:
// a code mask marks which characters are code.

export const MUTABLE = /\.(?:[cm]?js|jsx|ts|tsx)$/;

const SWAP = {
  '===': ['!==', 'comparison'], '!==': ['===', 'comparison'], '==': ['!=', 'comparison'], '!=': ['==', 'comparison'],
  '<': ['>=', 'comparison'], '>': ['<=', 'comparison'], '<=': ['>', 'comparison'], '>=': ['<', 'comparison'],
  '&&': ['||', 'logical'], '||': ['&&', 'logical'], true: ['false', 'boolean'], false: ['true', 'boolean'],
  '+': ['-', 'arithmetic'], '-': ['+', 'arithmetic'], '*': ['/', 'arithmetic'], '/': ['*', 'arithmetic']
};
const TOKEN = /===|!==|==|!=|<=|>=|=>|&&=?|\|\|=?|\?\?=?|\+\+|--|\+=|-=|\*\*=?|\*=|\/=|>>>=?|>>=?|<<=?|[<>+\-*/]|\btrue\b|\bfalse\b/y;
const BINARY = new Set(['+', '-', '*', '/']);
const REGEX_AFTER = new Set([...'(,=:[!&|?{};+-*%<>~^']);
const REGEX_WORDS = /(?:^|[^\w$])(?:return|typeof|case|do|else|in|of|void|yield|await|delete|throw|new)$/;

function lineEnd(text, index) {
  const end = text.indexOf('\n', index);
  return end === -1 ? text.length : end;
}

function blockEnd(text, index) {
  const end = text.indexOf('*/', index + 2);
  return end === -1 ? text.length : end + 2;
}

function previousCode(text, index) {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/.test(text[cursor])) cursor -= 1;
  return cursor;
}

function regexAllowed(text, index) {
  const before = previousCode(text, index);
  return before < 0 || REGEX_AFTER.has(text[before]) || REGEX_WORDS.test(text.slice(Math.max(0, before - 10), before + 1));
}

// End of a regex literal, or `index` when it is not one (closed on its line).
function regexEnd(text, index) {
  let inClass = false;
  for (let cursor = index + 1; cursor < text.length && text[cursor] !== '\n'; cursor += 1) {
    const char = text[cursor];
    if (char === '\\') cursor += 1;
    else if (char === '[') inClass = true;
    else if (char === ']') inClass = false;
    else if (char === '/' && !inClass) return cursor + 1 + (text.slice(cursor + 1).match(/^[a-z]*/)?.[0].length ?? 0);
  }
  return index;
}

function exprEnd(text, index) {
  let cursor = index;
  for (let depth = 1; cursor < text.length && depth > 0;) {
    const skip = skipNonCode(text, cursor);
    if (skip > cursor) { cursor = skip; continue; }
    depth += text[cursor] === '{' ? 1 : text[cursor] === '}' ? -1 : 0;
    cursor += 1;
  }
  return cursor;
}

function quoteEnd(text, index, quote) {
  let cursor = index + 1;
  while (cursor < text.length) {
    const char = text[cursor];
    if (char === '\\') cursor += 2;
    else if (char === quote) return cursor + 1;
    else if (quote !== '`' && char === '\n') return cursor;
    else if (quote === '`' && char === '$' && text[cursor + 1] === '{') cursor = exprEnd(text, cursor + 2);
    else cursor += 1;
  }
  return cursor;
}

function skipNonCode(text, index) {
  const [char, next] = [text[index], text[index + 1]];
  if (char === '/' && next === '/') return lineEnd(text, index);
  if (char === '/' && next === '*') return blockEnd(text, index);
  if (char === '"' || char === "'" || char === '`') return quoteEnd(text, index, char);
  if (char === '/' && regexAllowed(text, index)) return regexEnd(text, index);
  return index;
}

/** 1 for every character that is code; 0 inside strings, comments, templates and regexes. */
export function codeMask(text) {
  const mask = new Uint8Array(text.length);
  for (let index = 0; index < text.length;) {
    const skip = skipNonCode(text, index);
    if (skip > index) { index = skip; continue; }
    mask[index] = 1;
    index += 1;
  }
  return mask;
}

const mutant = (start, token, replacement, operator) => ({ start, end: start + token.length, original: token, replacement, operator });

// A unary sign (`-1`, `+x`) is not arithmetic between two operands; a literal
// (string, template) before the sign is an operand.
function binaryContext(text, index) {
  return /[\w$)\]`'"]/.test(text[previousCode(text, index)] ?? '');
}

function operatorMutants(text, mask, from, to) {
  const found = [];
  for (let index = from; index < to; index += 1) {
    if (!mask[index]) continue;
    TOKEN.lastIndex = index;
    const token = TOKEN.exec(text)?.[0];
    if (!token) continue;
    const swap = SWAP[token];
    if (swap && (!BINARY.has(token) || binaryContext(text, index))) found.push(mutant(index, token, swap[0], swap[1]));
    index += token.length - 1;
  }
  return found;
}

const delta = (char) => ('([{'.includes(char) ? 1 : ')]}'.includes(char) ? -1 : 0);

// Index of the code character that closes the bracket at `open`, on the same line.
function balanced(text, mask, open, to) {
  let depth = 0;
  for (let index = open; index < to; index += 1) {
    depth += mask[index] ? delta(text[index]) : 0;
    if (depth === 0) return index;
  }
  return -1;
}

// `return <expr>` whose expression ends on the same line (at `;`, at the `}`
// of a one-line block or at the end of the line) becomes `return undefined`.
function returnMutant(text, mask, from, to) {
  const match = /\breturn\s+/.exec(text.slice(from, to));
  if (!match || !mask[from + match.index]) return [];
  const start = from + match.index + match[0].length;
  let [end, depth] = [start, 0];
  for (; end < to; end += 1) {
    if (!mask[end]) continue;
    if (depth === 0 && (text[end] === ';' || text[end] === '}')) break;
    depth += delta(text[end]);
    if (depth < 0) return [];
  }
  const expression = text.slice(start, end).trimEnd();
  if (!expression || expression === 'undefined' || depth !== 0) return [];
  return [mutant(start, expression, 'undefined', 'return-value')];
}

function negateMutant(text, mask, from, to) {
  const match = /\bif\s*\(/.exec(text.slice(from, to));
  if (!match || !mask[from + match.index]) return [];
  const open = from + match.index + match[0].length - 1;
  const close = balanced(text, mask, open, to);
  if (close === -1) return [];
  const condition = text.slice(open + 1, close);
  return [{ start: open + 1, end: close, original: condition, replacement: `!(${condition})`, operator: 'negate-condition' }];
}

function lineStarts(text) {
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  return starts;
}

function lineMutants(text, mask, from, to) {
  if (/^\s*(?:import|export\s+(?:\*|\{[^}]*\})\s+from)\b/.test(text.slice(from, to))) return [];
  return [...operatorMutants(text, mask, from, to), ...returnMutant(text, mask, from, to), ...negateMutant(text, mask, from, to)];
}

/** Mutants of `file` on `lines` (1-based), in file order. Each one says how to apply itself. */
export function mutantsFor(file, text, lines) {
  const mask = codeMask(text);
  const starts = lineStarts(text);
  const out = [];
  for (const line of [...lines].sort((a, b) => a - b)) {
    const from = starts[line - 1];
    if (from === undefined) continue;
    const to = line < starts.length ? starts[line] - 1 : text.length;
    for (const item of lineMutants(text, mask, from, to).sort((a, b) => a.start - b.start)) out.push({ file, line, column: item.start - from + 1, ...item });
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
