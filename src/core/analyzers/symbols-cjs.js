import { closeOf, exportName } from './symbol-common.js';

// CommonJS exports for the JS symbol analyzer (spec 007, C4): what leaves the
// module through `module.exports = { a, b: c, d() {} }`, `module.exports = name`
// and `exports.x = …` / `module.exports.x = …`. Any other shape (computed key,
// spread, `Object.assign`, an expression) keeps the `commonjs-exports` doubt:
// the exported names are unknown and the queries say so.

const ID = '[A-Za-z_$][\\w$]*';
const MENTION = /(?<![\w$.])(?:module\.exports|exports\.[A-Za-z_$])/g;
const ASSIGN = new RegExp(`(module\\.)?exports(?:\\.(${ID}))?\\s*=(?!=)\\s*`, 'y');
// The whole value is one name: anchored at the value, ending at `;` or at its own line end.
const NAME_ONLY = new RegExp(`^(${ID})[ \\t]*(?:;|\\r?\\n|$)`);
const ALIAS = new RegExp(`^(${ID})(?:\\s*:\\s*(${ID}))?$`);
const INLINE = new RegExp(`^(?:async\\s+)?\\*?\\s*(${ID})\\s*[(:]`);

// `exports.x = value`: an identifier aliases a declaration; anything else is a new symbol.
function namedExport(ctx, found, tools, [at, from], name) {
  const local = NAME_ONLY.exec(ctx.code.slice(from, from + 200))?.[1];
  if (local && exportName(found, local, name)) return true;
  found.s.push([name, tools.isFunctionValue(ctx, from) ? 'function' : 'const', ctx.line(at), ctx.line(tools.statementEnd(ctx, from)), [name]]);
  return true;
}

// Top-level properties of the literal at `open`, as [start, end) offsets.
function properties(ctx, open) {
  const cuts = [open];
  const close = closeOf(ctx, open);
  for (let index = open + 1; index < close; index += 1) if (ctx.code[index] === ',' && ctx.depth[index] === ctx.depth[open] + 1) cuts.push(index);
  cuts.push(close);
  return cuts.slice(0, -1).map((start, index) => [start + 1, cuts[index + 1]]);
}

function inlineSymbol(ctx, tools, at, end, match) {
  const fn = match[0].endsWith('(') || tools.isFunctionValue(ctx, at + match[0].length);
  return [match[1], fn ? 'function' : 'const', ctx.line(at), ctx.line(end), [match[1]]];
}

// `{ a, b: c }` alias declarations (those lines are not local uses); `d() {}` and `e: value` are symbols.
function literalExport(ctx, found, tools, open) {
  for (const [start, end] of properties(ctx, open)) {
    const at = start + Math.max(0, ctx.code.slice(start, end).search(/\S/));
    const text = ctx.code.slice(at, end).trim();
    const alias = ALIAS.exec(text);
    const inline = INLINE.exec(text);
    if (alias && exportName(found, alias[2] ?? alias[1], alias[1])) found.quiet.push(ctx.line(at));
    else if (inline) found.s.push(inlineSymbol(ctx, tools, at, end, inline));
    else if (text) return false;
  }
  return true;
}

function analyze(ctx, found, tools, at) {
  ASSIGN.lastIndex = at;
  const match = ASSIGN.exec(ctx.code);
  if (!match || ctx.depth[at] !== 0 || (!match[1] && !match[2])) return false;
  const from = ASSIGN.lastIndex;
  if (match[2]) return namedExport(ctx, found, tools, [at, from], match[2]);
  if (ctx.code[from] === '{') return literalExport(ctx, found, tools, from);
  const local = NAME_ONLY.exec(ctx.code.slice(from, from + 200))?.[1];
  return Boolean(local && found.s.some(([name]) => name === local) && exportName(found, local, 'default'));
}

/** Adds CommonJS exports to `found` ({ s, bound, r, unsure, quiet }); one doubt for what it cannot read. */
export function commonJsExports(ctx, found, tools) {
  for (const match of ctx.code.matchAll(MENTION)) {
    if (analyze(ctx, found, tools, match.index)) continue;
    found.unsure.push(['commonjs-exports', null, ctx.line(match.index)]);
    return;
  }
}
