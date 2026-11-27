import { lineIndex } from './mask.js';
import { bindingsOf, depthMap, closeOf } from './symbol-common.js';

// Symbol extraction for brace languages (Go, Java, PHP; spec 007, RF-C4-2),
// lexical like the JS and Python analyzers. A language is a table (see
// symbols-go.js): its mask, its declarations — `top` level, or `member` of a
// container — what counts as exported and how its imports bind names. A
// `class` names its members `Class.member`, exported as `member` (static
// access `Class.member`); a `group` (Go `var ( … )`) adds its members as
// top-level names. A Go method is `Type.Method`, reached through a value of
// its receiver type, so it is exported as `Type`.

// A declaration ends at its body's closing brace, at `;` or (Go) at the end of its line.
function declEnd(ctx, from, newline) {
  const base = ctx.depth[from];
  for (let index = from; index < ctx.code.length; index += 1) {
    if (ctx.depth[index] !== base) continue;
    const char = ctx.code[index];
    if (char === '{') return closeOf(ctx, index);
    if (char === ';' || (newline && char === '\n')) return index - (char === '\n' ? 1 : 0);
  }
  return ctx.code.length - 1;
}

function declare(ctx, lang, match, kind, container) {
  const { name = '', recv, mods = '' } = match.groups;
  const at = match.index + match[0].search(/\S/);
  const end = declEnd(ctx, match.index + match[0].length, lang.newline);
  const owner = container ?? recv;
  const exported = lang.exported(name, mods) && (!recv || lang.exported(recv, ''));
  return { at, end, symbol: [owner ? `${owner}.${name}` : name, kind, ctx.line(at), ctx.line(end), exported ? [recv ?? name] : []] };
}

// Matches of the `where` declarations at bracket `depth`, with their offsets (one pass per file).
function matches(ctx, lang, where, depth) {
  return lang.decls.filter((decl) => decl[2] === where)
    .flatMap(([pattern, kind]) => [...ctx.code.matchAll(pattern)].map((match) => ({ match, kind, at: match.index + match[0].search(/\S/) })))
    .filter(({ at }) => ctx.depth[at] === depth);
}

function declarations(ctx, lang) {
  const members = matches(ctx, lang, 'member', 1);
  const out = [];
  for (const { match, kind } of matches(ctx, lang, 'top', 0)) {
    const top = declare(ctx, lang, match, kind, null);
    if (kind !== 'group') out.push(top.symbol);
    if (kind !== 'class' && kind !== 'group') continue;
    const grouped = kind === 'group' ? (match.groups.group === 'type' ? 'type' : 'const') : null;
    for (const item of members.filter(({ at }) => at > top.at && at < top.end)) out.push(declare(ctx, lang, item.match, grouped ?? item.kind, grouped ? null : top.symbol[0]).symbol);
  }
  return out.sort((a, b) => a[2] - b[2]);
}

/** `{ code, symbols }` of a brace language described by `lang`. */
export function braceLanguage(lang) {
  const code = (text) => {
    const masked = lang.mask(text);
    return { text, code: masked, depth: depthMap(masked), line: lineIndex(text), skip: [] };
  };
  const symbols = (text) => {
    const ctx = code(text);
    const { bound, unsure } = lang.imports(ctx);
    return { s: declarations(ctx, lang), b: bindingsOf(ctx, bound, unsure, lang.escape), r: [], u: unsure };
  };
  return { code, symbols };
}

/** Each `pattern` match on the masked code, skipped as a statement, with the source text between its quotes. */
export function statements(ctx, pattern) {
  return [...ctx.code.matchAll(pattern)].map((match) => {
    ctx.skip.push([match.index, match.index + match[0].length]);
    const quote = match.index + match[0].search(/["'`]/);
    const close = ctx.code.indexOf(ctx.code[quote], quote + 1);
    return { match, line: ctx.line(match.index), quoted: quote < match.index ? null : ctx.text.slice(quote + 1, close) };
  });
}
