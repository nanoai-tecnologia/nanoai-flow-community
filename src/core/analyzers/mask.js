// Comment/string-aware masking for the symbol analyzers (spec 007, C4). The
// masked text has the SAME length and line breaks as the source: comments and
// the contents of strings, templates and regex literals become spaces, while
// quotes stay, so an index found in the mask reads the original specifier and
// a line number found in the mask is the source line. Template expressions
// (`${...}`) stay code. Lexical, not a parser: good enough to stop a name in a
// comment or string from counting as a call.

const REGEX_AFTER_CHAR = /[(,=:[!&|?{};+\-*%<>~^]/;
const REGEX_AFTER_WORD = /^(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await)$/;

// Output is built in chunks: untouched code is copied as slices, masked
// ranges are blanked once (line breaks kept). Ranges only move forward.
function blank(state, from, to) {
  if (to <= from) return;
  state.parts.push(state.text.slice(state.copied, from), state.text.slice(from, to).replace(/[^\r\n]/g, ' '));
  state.copied = to;
}

function comment(state, from, to) {
  blank(state, from, to);
  state.comments.push([from, to]);
}

function skipLine(state) {
  const end = state.text.indexOf('\n', state.i);
  const stop = end === -1 ? state.text.length : end;
  comment(state, state.i, stop);
  state.i = stop;
}

function skipBlock(state, close) {
  const end = state.text.indexOf(close, state.i + 2);
  const stop = end === -1 ? state.text.length : end + close.length;
  comment(state, state.i, stop);
  state.i = stop;
}

// Contents between `quote`s (escapes honored unless `raw`); the quotes themselves stay.
function skipString(state, quote, multiline = false, raw = false) {
  let index = state.i + quote.length;
  while (index < state.text.length && !state.text.startsWith(quote, index)) {
    if (state.text[index] === '\n' && !multiline) break;
    index += state.text[index] === '\\' && !raw ? 2 : 1;
  }
  blank(state, state.i + quote.length, Math.min(index, state.text.length));
  state.i = Math.min(index + quote.length, state.text.length);
}

const templateStop = (text, index) => text[index] === '`' || (text[index] === '$' && text[index + 1] === '{');

// Template text up to the closing backtick or the next `${`.
function skipTemplate(state) {
  let index = state.i;
  while (index < state.text.length && !templateStop(state.text, index)) index += state.text[index] === '\\' ? 2 : 1;
  blank(state, state.i, Math.min(index, state.text.length));
  const expression = state.text[index] === '$';
  if (expression) state.templates.push(0);
  state.i = index + (expression ? 2 : 1);
}

// Previous code character in the source, stepping over whitespace and comments.
function previousCode(state) {
  let index = state.i - 1;
  let last = state.comments.length - 1;
  while (index >= 0) {
    while (last >= 0 && state.comments[last][0] > index) last -= 1;
    if (last >= 0 && index < state.comments[last][1]) { index = state.comments[last][0] - 1; continue; }
    if (!/\s/.test(state.text[index])) return index;
    index -= 1;
  }
  return -1;
}

function regexAllowed(state) {
  const index = previousCode(state);
  if (index < 0 || REGEX_AFTER_CHAR.test(state.text[index])) return true;
  let start = index;
  while (start > 0 && /[\w$]/.test(state.text[start - 1])) start -= 1;
  return REGEX_AFTER_WORD.test(state.text.slice(start, index + 1));
}

function skipRegex(state) {
  let index = state.i + 1;
  let inClass = false;
  while (index < state.text.length) {
    const char = state.text[index];
    if (char === '\n') { state.i += 1; return; }
    if (char === '\\') { index += 2; continue; }
    if (char === '/' && !inClass) break;
    if (char === '[') inClass = true;
    if (char === ']') inClass = false;
    index += 1;
  }
  let flags = index + 1;
  while (/[a-z]/.test(state.text[flags] ?? '')) flags += 1;
  blank(state, state.i + 1, index);
  blank(state, index + 1, flags);
  state.i = flags;
}

// Braces inside a template expression: the `}` that closes `${` resumes the template.
function templateBrace(state, char) {
  const top = state.templates.length - 1;
  if (top < 0 || (char !== '{' && char !== '}')) return false;
  if (char === '{') { state.templates[top] += 1; return false; }
  if (state.templates[top] > 0) { state.templates[top] -= 1; return false; }
  state.templates.pop();
  state.i += 1;
  skipTemplate(state);
  return true;
}

function jsStep(state) {
  const char = state.text[state.i];
  const next = state.text[state.i + 1];
  if (char === '/' && next === '/') return skipLine(state);
  if (char === '/' && next === '*') return skipBlock(state, '*/');
  if (char === "'" || char === '"') return skipString(state, char);
  if (char === '`') { state.i += 1; return skipTemplate(state); }
  if (char === '/' && regexAllowed(state)) return skipRegex(state);
  if (!templateBrace(state, char)) state.i += 1;
  return undefined;
}

// Ordinary characters are skipped in bulk: only these can change the state.
const JS_SPECIAL = /[/'"`{}]/g;
const PY_SPECIAL = /[#'"]/g;

function scan(text, special, step) {
  const state = { text, parts: [], copied: 0, comments: [], i: 0, templates: [] };
  while (state.i < text.length) {
    special.lastIndex = state.i;
    const next = special.exec(text);
    if (!next) break;
    state.i = next.index;
    step(state);
  }
  state.parts.push(text.slice(state.copied));
  return state.parts.join('');
}

export function maskJs(text) {
  return scan(text, JS_SPECIAL, jsStep);
}

function pythonStep(state) {
  const char = state.text[state.i];
  if (char === '#') return skipLine(state);
  if (char !== "'" && char !== '"') { state.i += 1; return undefined; }
  const triple = state.text.startsWith(char.repeat(3), state.i);
  return skipString(state, triple ? char.repeat(3) : char, triple);
}

export function maskPython(text) {
  return scan(text, PY_SPECIAL, pythonStep);
}

// C-family code (Go, Java, PHP): `//` and `/* */` comments, quoted strings,
// Go raw strings (backticks, no escapes) and Java text blocks; for PHP, `#`
// comments (not `#[` attributes) and strings spanning lines.
function cStep(state, php = false) {
  const { text, i } = state;
  if (text.startsWith('//', i) || (php && text[i] === '#' && text[i + 1] !== '[')) return skipLine(state);
  if (text.startsWith('/*', i)) return skipBlock(state, '*/');
  if (text[i] === '`') return skipString(state, '`', true, true);
  if (text.startsWith('"""', i)) return skipString(state, '"""', true);
  if (text[i] === "'" || text[i] === '"') return skipString(state, text[i], php);
  state.i += 1;
  return undefined;
}

const C_SPECIAL = /[/'"`]/g;

export function maskC(text) {
  return scan(text, C_SPECIAL, cStep);
}

// PHP heredoc/nowdoc (`<<<ID`, `<<<"ID"`, `<<<'ID'`): the body up to the line
// that starts with ID is text.
const HEREDOC = /<<<[ \t]*(['"]?)([A-Za-z_]\w*)\1\r?\n/y;

function phpStep(state) {
  if (state.text[state.i] !== '<') return cStep(state, true);
  HEREDOC.lastIndex = state.i;
  const open = HEREDOC.exec(state.text);
  if (!open) { state.i += 1; return undefined; }
  const body = state.i + open[0].length;
  const close = new RegExp(`^[ \\t]*${open[2]}\\b`, 'm').exec(state.text.slice(body));
  const end = close ? body + close.index : state.text.length;
  blank(state, body, end);
  state.i = end;
  return undefined;
}

const PHP_SPECIAL = /[/'"`#<]/g;
// HTML before `<?php` and after `?>` is text, not code.
const outsidePhp = (text) => text.replace(/(^|\?>)([\s\S]*?)(?=<\?|$)/g, (_, close, html) => close + html.replace(/[^\r\n]/g, ' '));

export function maskPhp(text) {
  return scan(outsidePhp(text), PHP_SPECIAL, phpStep);
}

/** 1-based line of each index, by binary search over line starts. */
export function lineIndex(text) {
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle; else high = middle - 1;
    }
    return low + 1;
  };
}
