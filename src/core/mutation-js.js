// JS/TS language for the diff mutants (spec 007, B2): the code mask (strings,
// comments, template literals and regex literals are never code), the operator
// tokens and how an `if` condition reads. The operators live in mutation.js.

const TOKEN = /===|!==|==|!=|<=|>=|=>|&&=?|\|\|=?|\?\?=?|\+\+|--|\+=|-=|\*\*=?|\*=|\/=|>>>=?|>>=?|<<=?|[<>+\-*/]|\btrue\b|\bfalse\b/y;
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

/**
 * 1 for every character that is code; 0 inside strings, comments, templates and
 * regexes. The closing quote of a string or template is code: the literal
 * reads as an operand before a sign (`'a' + b`).
 */
export function codeMask(text) {
  const mask = new Uint8Array(text.length);
  for (let index = 0; index < text.length;) {
    const skip = skipNonCode(text, index);
    if (skip > index && text[index] !== '/' && /['"`]/.test(text[skip - 1])) mask[skip - 1] = 1;
    if (skip > index) { index = skip; continue; }
    mask[index] = 1;
    index += 1;
  }
  return mask;
}

export const JS = {
  files: /\.(?:[cm]?js|jsx|ts|tsx)$/, mask: codeMask, token: TOKEN, operand: /[\w$)\]`'"]/,
  // Only plain JS has a syntax check; TS and JSX mutants run as they are.
  compile: (file) => (/\.[cm]?js$/.test(file) ? `"${process.execPath}" --check "${file}"` : null),
  crash: /\bSyntaxError\b|ERR_MODULE_NOT_FOUND|Cannot find module/,
  swap: { '===': ['!==', 'comparison'], '!==': ['===', 'comparison'], '&&': ['||', 'logical'], '||': ['&&', 'logical'], true: ['false', 'boolean'], false: ['true', 'boolean'] },
  skip: /^\s*(?:import|export\s+(?:\*|\{[^}]*\})\s+from)\b/, stops: ';}', none: 'undefined',
  head: /\bif\s*\(/, ends: (text, index) => text[index] === ')', negate: (condition) => `!(${condition})`
};
