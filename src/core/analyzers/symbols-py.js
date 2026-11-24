import { maskPython, lineIndex } from './mask.js';
import { nameOffsets, memberOffsets, binding } from './symbol-common.js';

// Python symbol extraction (spec 007, RF-C4-2, RF-C4-3): top-level `def`,
// `class` and assignments with indentation ranges, `from x import a as b`,
// `import x.y as z` (members `z.f`), and where each imported name is used.
// Specifiers use the graph's `py:` form so graph.js resolves them. An
// `__init__.py` re-exports what it imports (the package facade).

const ID = '[A-Za-z_]\\w*';
const TOP = new RegExp(`^(?:(?:async[ \\t]+)?def[ \\t]+(${ID})|class[ \\t]+(${ID})|(${ID})[ \\t]*(?::[^=\\n]*)?=(?!=))`, 'gm');
const FROM = /^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm;
const PLAIN = /^[ \t]*import[ \t]+([^\n]+)/gm;
const DYNAMIC = [[/(?<![\w.])importlib\.import_module\s*\(/g, 'dynamic-import-expression'], [/(?<![\w.])__import__\s*\(/g, 'dynamic-import-expression'], [/(?<![\w.])(?:eval|exec)\s*\(/g, 'eval']];

const join = (spec, name) => `${spec}${spec.endsWith('.') ? '' : '.'}${name}`;

function blockEnd(lines, start) {
  let end = start;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (!lines[index].trim()) continue;
    if (!/^[ \t]/.test(lines[index])) break;
    end = index;
  }
  return end;
}

function exportedNames(text) {
  const all = text.match(/^__all__\s*=\s*[[(]([^\])]*)[\])]/m)?.[1];
  return all ? new Set([...all.matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1])) : null;
}

function declarations(ctx) {
  const lines = ctx.code.split('\n');
  const all = exportedNames(ctx.text);
  return [...ctx.code.matchAll(TOP)].map((match) => {
    const name = match[1] ?? match[2] ?? match[3];
    const line = ctx.line(match.index);
    const exported = all ? all.has(name) : !name.startsWith('_');
    return [name, match[1] ? 'function' : match[2] ? 'class' : 'const', line, blockEnd(lines, line - 1) + 1, exported ? [name] : []];
  });
}

function names(list) {
  return list.replace(/[()]/g, '').split(',').map((item) => item.trim().match(new RegExp(`^(${ID}|\\*)(?:\\s+as\\s+(${ID}))?$`))).filter(Boolean).map((m) => [m[1], m[2] ?? m[1]]);
}

function imports(ctx, unsure) {
  const found = [];
  for (const match of ctx.code.matchAll(FROM)) {
    ctx.skip.push([match.index, match.index + match[0].length]);
    for (const [imported, local] of names(match[2])) {
      if (imported === '*') unsure.push(['wildcard-import', `py:${match[1]}`, ctx.line(match.index)]);
      else found.push([`py:${match[1]}`, imported, local]);
    }
  }
  for (const match of ctx.code.matchAll(PLAIN)) {
    ctx.skip.push([match.index, match.index + match[0].length]);
    for (const item of match[1].split(',')) {
      const parts = item.trim().match(new RegExp(`^(${ID}(?:\\.${ID})*)(?:\\s+as\\s+(${ID}))?$`));
      if (parts) found.push([`py:${parts[1]}`, '*', parts[2] ?? parts[1]]);
    }
  }
  return found;
}

// A name imported from a module may itself be a module (`from pkg import mod`):
// its `mod.f` uses are stored as members of `pkg.mod`.
function references(ctx, bound, unsure) {
  const out = [];
  for (const [spec, imported, local] of bound) {
    const { members, escaped } = memberOffsets(ctx.code, local, ctx.skip);
    const moduleSpec = imported === '*' ? spec : join(spec, imported);
    for (const [member, offsets] of [...members].sort()) out.push(binding(moduleSpec, member, `${local}.${member}`, offsets, ctx.line));
    if (imported !== '*') out.push(binding(spec, imported, local, nameOffsets(ctx.code, local, ctx.skip), ctx.line));
    else if (escaped.length) unsure.push(['namespace-escape', spec, ctx.line(escaped[0])]);
  }
  return out;
}

function dynamic(ctx) {
  return DYNAMIC.flatMap(([pattern, reason]) => [...ctx.code.matchAll(pattern)].map((match) => [reason, null, ctx.line(match.index)]));
}

export function pyCode(text) {
  return { text, code: maskPython(text), line: lineIndex(text), skip: [] };
}

export function pySymbols(text, file = '') {
  const ctx = pyCode(text);
  const unsure = dynamic(ctx);
  const bound = imports(ctx, unsure);
  const facade = /(^|\/)__init__\.py$/.test(file);
  const reexports = facade ? bound.filter(([, imported]) => imported !== '*').map(([spec, imported, local]) => [spec, imported, local]) : [];
  if (facade) for (const [reason, spec] of unsure) if (reason === 'wildcard-import') reexports.push([spec, '*', '*']);
  return ({ s: declarations(ctx), b: references(ctx, bound, unsure), r: reexports, u: unsure });
}
