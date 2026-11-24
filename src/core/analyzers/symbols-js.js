import { maskJs, lineIndex } from './mask.js';
import { nameOffsets, memberOffsets, binding } from './symbol-common.js';

// JS/TS symbol extraction (spec 007, RF-C4-1, RF-C4-3): top-level
// declarations with line ranges, imports by name, re-exports and where each
// imported name is referenced. Regex over masked code plus a bracket-depth
// map: depth 0 = top level. Only relative specifiers matter (the graph keeps
// only relative JS edges).

const ID = '[A-Za-z_$][\\w$]*';
const DECL = new RegExp(`^[ \\t]*(?<exp>export[ \\t]+)?(?<def>default[ \\t]+)?(?:declare[ \\t]+)?(?:abstract[ \\t]+)?(?:async[ \\t]+)?(?:(?<fn>function)[ \\t]*\\*?[ \\t]*(?<fname>${ID})?|(?<cls>class)(?:[ \\t]+(?!extends\\b)(?<cname>${ID}))?|(?<tkind>interface|enum|type)[ \\t]+(?<tname>${ID})|(?:const|let|var)[ \\t]+(?<vname>${ID})[ \\t]*[=:])`, 'gm');
const DEFAULT_EXPR = /^[ \t]*export[ \t]+default[ \t]+(?!(?:async[ \t]+)?function\b|(?:abstract[ \t]+)?class\b)/gm;
const IMPORT = /^[ \t]*import[ \t]+(?:type[ \t]+)?([^;'"]*?)[ \t]*\bfrom[ \t]*(['"])/gm;
const REEXPORT = /^[ \t]*export[ \t]+(?:type[ \t]+)?\{([^}]*)\}\s*from[ \t]*(['"])/gm;
const REEXPORT_STAR = new RegExp(`^[ \\t]*export[ \\t]*\\*[ \\t]*(?:as[ \\t]+(${ID})[ \\t]*)?from[ \\t]*(['"])`, 'gm');
const EXPORT_LIST = /^[ \t]*export[ \t]+(?:type[ \t]+)?\{([^}]*)\}(?!\s*from\b)/gm;
const REQUIRE_BIND = new RegExp(`\\b(?:const|let|var)[ \\t]+(\\{[^}]*\\}|${ID})\\s*=\\s*require\\s*\\(\\s*(['"])`, 'g');
const LOOSE = [[/(?<![\w$.])require\s*\(\s*(['"]?)/g, 'require'], [/(?<![\w$.])import\s*\(\s*(['"]?)/g, 'dynamic-import']];
const EVAL = /(?<![\w$.])(?:eval\s*\(|new\s+Function\s*\()/g;
const COMMONJS = /(?<![\w$.])(?:module\.exports|exports\.[A-Za-z_$])/;
const NON_SPACE = /\S/g;
const OPEN = new Set(['{', '(', '[']);
const CLOSE = new Set(['}', ')', ']']);
const BRACKETS = /[{}()[\]]/g;

// depth[i] = bracket depth before code[i], filled between brackets in bulk.
function depthMap(code) {
  const depth = new Int32Array(code.length + 1);
  let level = 0;
  let from = 0;
  for (const match of code.matchAll(BRACKETS)) {
    depth.fill(level, from, match.index + 1);
    level = OPEN.has(match[0]) ? level + 1 : Math.max(0, level - 1);
    from = match.index + 1;
  }
  depth.fill(level, from);
  return depth;
}

function closeOf(ctx, open) {
  for (let index = open + 1; index < ctx.code.length; index += 1) if (ctx.depth[index + 1] === ctx.depth[open] && CLOSE.has(ctx.code[index])) return index;
  return ctx.code.length - 1;
}

// `{` of a body (after the parameter list for a function); `;` first = no body.
function blockEnd(ctx, from, params) {
  let index = from;
  if (params) index = closeOf(ctx, Math.max(from, ctx.code.indexOf('(', from)));
  for (; index < ctx.code.length; index += 1) {
    if (ctx.code[index] === '{') return closeOf(ctx, index);
    if (ctx.code[index] === ';' && ctx.depth[index] === ctx.depth[from]) return index;
  }
  return ctx.code.length - 1;
}

function continues(code, newline) {
  let before = newline - 1;
  while (before >= 0 && /[ \t\r]/.test(code[before])) before -= 1;
  NON_SPACE.lastIndex = newline + 1;
  const after = NON_SPACE.exec(code)?.[0];
  return /[=,(+[{\-*/%&|?:>.!]/.test(code[before] ?? '') || /[.?:+\-*/%&|^,=)\]}>]/.test(after ?? '');
}

function statementEnd(ctx, from) {
  const base = ctx.depth[from];
  for (let index = from; index < ctx.code.length; index += 1) {
    if (ctx.depth[index] !== base) continue;
    if (ctx.code[index] === ';') return index;
    if (ctx.code[index] === '\n' && !continues(ctx.code, index)) return index - 1;
  }
  return ctx.code.length - 1;
}

const isFunctionValue = (ctx, from) => new RegExp(`^\\s*(?:async\\s+)?(?:function\\b|\\([^()]*\\)\\s*=>|${ID}\\s*=>)`).test(ctx.code.slice(from, from + 300));

function declaration(ctx, match) {
  const g = match.groups;
  const at = match.index + match[0].length - match[0].trimStart().length;
  const from = match.index + match[0].length;
  const block = g.cls || g.tkind === 'interface' || g.tkind === 'enum';
  const kind = g.fn ? 'function' : g.cls ? 'class' : g.tkind ? 'type' : isFunctionValue(ctx, from) ? 'function' : 'const';
  const end = g.fn ? blockEnd(ctx, from, true) : block ? blockEnd(ctx, from, false) : statementEnd(ctx, from);
  const name = g.fname ?? g.cname ?? g.tname ?? g.vname ?? 'default';
  return [name, kind, ctx.line(at), ctx.line(end), g.exp ? [g.def ? 'default' : name] : []];
}

function specAt(ctx, quote) {
  const close = ctx.code.indexOf(ctx.code[quote], quote + 1);
  ctx.skip.push([quote, close + 1]);
  return ctx.text.slice(quote + 1, close);
}

const quoteIndex = (match) => match.index + match[0].length - 1;

function namedList(list) {
  return list.split(',').map((item) => item.trim().replace(/^type\s+/, '').match(new RegExp(`^(${ID})(?:\\s+as\\s+(${ID}))?$`))).filter(Boolean).map((m) => [m[1], m[2] ?? m[1]]);
}

function clause(text) {
  const named = text.match(/\{([^}]*)\}/);
  const out = named ? namedList(named[1]) : [];
  for (const part of text.replace(/\{[^}]*\}/, '').split(',').map((item) => item.trim()).filter(Boolean)) {
    const ns = part.match(new RegExp(`^\\*\\s*as\\s+(${ID})$`));
    if (ns) out.push(['*', ns[1]]);
    else if (new RegExp(`^${ID}$`).test(part)) out.push(['default', part]);
  }
  return out;
}

function imports(ctx) {
  const found = [];
  for (const match of ctx.code.matchAll(IMPORT)) {
    if (ctx.depth[match.index] !== 0) continue;
    ctx.skip.push([match.index, quoteIndex(match)]);
    const spec = specAt(ctx, quoteIndex(match));
    for (const [imported, local] of clause(match[1])) found.push([spec, imported, local]);
  }
  for (const match of ctx.code.matchAll(REQUIRE_BIND)) {
    ctx.bound.add(match.index + match[0].lastIndexOf('require'));
    const spec = specAt(ctx, quoteIndex(match));
    ctx.skip.push([match.index, quoteIndex(match)]);
    const pairs = match[1].startsWith('{') ? namedList(match[1].slice(1, -1).replace(/:/g, ' as ')) : [['*', match[1]]];
    for (const [imported, local] of pairs) found.push([spec, imported, local]);
  }
  return found.filter(([spec]) => spec.startsWith('.'));
}

function looseImports(ctx) {
  const unsure = [];
  for (const [pattern, kind] of LOOSE) {
    for (const match of ctx.code.matchAll(pattern)) {
      if (ctx.bound.has(match.index)) continue;
      const spec = match[1] ? specAt(ctx, quoteIndex(match)) : null;
      if (spec === null) unsure.push([`${kind}-expression`, null, ctx.line(match.index)]);
      else if (spec.startsWith('.')) unsure.push([`${kind}-literal`, spec, ctx.line(match.index)]);
    }
  }
  for (const match of ctx.code.matchAll(EVAL)) unsure.push(['eval', null, ctx.line(match.index)]);
  // CommonJS exports are not analyzed: which name leaves the module is unknown.
  const commonjs = COMMONJS.exec(ctx.code);
  if (commonjs) unsure.push(['commonjs-exports', null, ctx.line(commonjs.index)]);
  return unsure;
}

function reexports(ctx, unsure) {
  const out = [];
  for (const match of ctx.code.matchAll(REEXPORT)) {
    const spec = specAt(ctx, quoteIndex(match));
    for (const [imported, exported] of namedList(match[1])) out.push([spec, imported, exported]);
  }
  for (const match of ctx.code.matchAll(REEXPORT_STAR)) {
    const spec = specAt(ctx, quoteIndex(match));
    if (match[1]) unsure.push(['namespace-reexport', spec, ctx.line(match.index)]);
    else out.push([spec, '*', '*']);
  }
  return out.filter(([spec]) => spec.startsWith('.'));
}

// `export { a as b }` of a declared name marks it exported; of an imported one, a re-export.
function exportLists(ctx, symbols, bound, out) {
  for (const match of ctx.code.matchAll(EXPORT_LIST)) {
    ctx.skip.push([match.index, match.index + match[0].length]);
    for (const [local, exported] of namedList(match[1])) {
      const symbol = symbols.find(([name]) => name === local);
      const source = bound.find(([, , name]) => name === local);
      if (symbol) symbol[4].push(exported);
      else if (source) out.push([source[0], source[1], exported]);
    }
  }
}

function defaultExpressions(ctx, symbols, unsure) {
  for (const match of ctx.code.matchAll(DEFAULT_EXPR)) {
    const from = match.index + match[0].length;
    const named = new RegExp(`^(${ID})\\s*(?:;|$)`, 'm').exec(ctx.code.slice(from, from + 200))?.[1];
    const symbol = named && symbols.find(([name]) => name === named);
    if (symbol) { symbol[4].push('default'); continue; }
    const fn = isFunctionValue(ctx, from);
    symbols.push(['default', fn ? 'function' : 'const', ctx.line(match.index), ctx.line(statementEnd(ctx, from)), ['default']]);
    if (!fn) unsure.push(['default-expression', null, ctx.line(match.index)]);
  }
}

function references(ctx, bound, unsure) {
  const out = [];
  for (const [spec, imported, local] of bound) {
    if (imported !== '*') { out.push(binding(spec, imported, local, nameOffsets(ctx.code, local, ctx.skip), ctx.line)); continue; }
    const { members, escaped } = memberOffsets(ctx.code, local, ctx.skip);
    for (const [member, offsets] of [...members].sort()) out.push(binding(spec, member, `${local}.${member}`, offsets, ctx.line));
    if (escaped.length) unsure.push(['namespace-escape', spec, ctx.line(escaped[0])]);
  }
  return out;
}

function context(text) {
  const code = maskJs(text);
  return { text, code, depth: depthMap(code), line: lineIndex(text), skip: [], bound: new Set() };
}

function jsDeclarations(ctx) {
  return [...ctx.code.matchAll(DECL)].filter((match) => ctx.depth[match.index + match[0].length - match[0].trimStart().length] === 0).map((match) => declaration(ctx, match));
}

export function jsSymbols(text) {
  const ctx = context(text);
  const bound = imports(ctx);
  const unsure = looseImports(ctx);
  const r = reexports(ctx, unsure);
  const s = jsDeclarations(ctx);
  exportLists(ctx, s, bound, r);
  defaultExpressions(ctx, s, unsure);
  return ({ s, b: references(ctx, bound, unsure), r, u: unsure });
}

/** Masked code and line lookup, for query-time local references. */
export const jsCode = (text) => context(text);
