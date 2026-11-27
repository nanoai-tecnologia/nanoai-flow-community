// Shared pieces of the symbol analyzers (spec 007, C4): lexical references
// of a name in masked code, and the compact record stored per graph node.
//
// Node record (`sym` in graph.json), compact arrays to keep the file small:
//   s: [name, kind, line, end, aliases?]   EXPORTED top-level declarations;
//      kind f(unction) c(lass) v(alue) t(ype); `aliases` only when the
//      exported names differ from [name] (e.g. ['default'])
//   b: [spec, [imported, local?, lines, more?]...]   uses of imported names,
//      grouped by specifier; `local` only when it differs from `imported`;
//      a namespace member is its own entry with local `ns.member`
//   r: [spec, imported, exportedAs]          re-exports ('*' = wildcard)
//   u: [reason, spec|null, line]             what the analyzer cannot see
// Non-exported declarations are not stored: queries read them from the file.

export const MAX_LINES = 20;
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function inside(ranges, index) {
  return ranges.some(([from, to]) => index >= from && index < to);
}

// `x.name` is a property, not the binding; `...name` (spread) is the binding.
function isProperty(code, index) {
  let before = index - 1;
  while (before >= 0 && (code[before] === ' ' || code[before] === '\t')) before -= 1;
  return code[before] === '.' && code[before - 1] !== '.';
}

/** Offsets where `name` occurs as an identifier (not a property), outside `skip` ranges. */
export function nameOffsets(code, name, skip = []) {
  const pattern = new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`, 'g');
  return [...code.matchAll(pattern)].map((match) => match.index).filter((index) => !inside(skip, index) && !isProperty(code, index));
}

/** `ns.member` accesses: Map member → offsets; `escaped` = offsets of `ns` used whole. */
export function memberOffsets(code, ns, skip = []) {
  const members = new Map();
  const escaped = [];
  const access = new RegExp(`^\\s*\\??\\.\\s*([A-Za-z_$][\\w$]*)`);
  for (const index of nameOffsets(code, ns, skip)) {
    const member = access.exec(code.slice(index + ns.length, index + ns.length + 80))?.[1];
    if (member) members.set(member, [...(members.get(member) ?? []), index]);
    else escaped.push(index);
  }
  return { members, escaped };
}

/** Sorted unique lines, capped at MAX_LINES; `more` counts the rest. */
export function capLines(offsets, line) {
  const lines = [...new Set(offsets.map(line))].sort((a, b) => a - b);
  return { lines: lines.slice(0, MAX_LINES), more: Math.max(0, lines.length - MAX_LINES) };
}

export function binding(spec, imported, local, offsets, line) {
  const { lines, more } = capLines(offsets, line);
  return more ? [spec, imported, local, lines, more] : [spec, imported, local, lines];
}

/**
 * Uses of imported names. `bound` = [spec, imported, local, whole?]: a name, or
 * `*` for a namespace whose `ns.member` uses are recorded per member; `whole`
 * (a class) also records every use of `ns` itself. A namespace used without a
 * member is a doubt (`escape`).
 */
export function bindingsOf(ctx, bound, unsure, escape = 'namespace-escape') {
  const out = [];
  for (const [spec, imported, local, whole] of bound) {
    if (imported !== '*') { out.push(binding(spec, imported, local, nameOffsets(ctx.code, local, ctx.skip), ctx.line)); continue; }
    const { members, escaped } = memberOffsets(ctx.code, local, ctx.skip);
    for (const [member, offsets] of [...members].sort()) out.push(binding(spec, member, `${local}.${member}`, offsets, ctx.line));
    if (whole) out.push(binding(spec, whole, local, nameOffsets(ctx.code, local, ctx.skip), ctx.line));
    if (escaped.length) unsure.push([escape, spec, ctx.line(escaped[0])]);
  }
  return out;
}

/** Exports `local` as `exported`: a declared symbol gains the name, an imported one becomes a re-export. */
export function exportName(found, local, exported) {
  const symbol = found.s.find(([name]) => name === local);
  const source = found.bound.find(([, , name]) => name === local);
  if (symbol) symbol[4].push(exported);
  else if (source) found.r.push([source[0], source[1], exported]);
  return Boolean(symbol || source);
}

const OPEN = new Set(['{', '(', '[']);
const CLOSE = new Set(['}', ')', ']']);
const BRACKETS = /[{}()[\]]/g;

/** depth[i] = bracket depth before code[i], filled between brackets in bulk. */
export function depthMap(code) {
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

/** Index of the bracket that closes the one at `open` (`ctx` = { code, depth }). */
export function closeOf(ctx, open) {
  for (let index = open + 1; index < ctx.code.length; index += 1) if (ctx.depth[index + 1] === ctx.depth[open] && CLOSE.has(ctx.code[index])) return index;
  return ctx.code.length - 1;
}

const KINDS = { function: 'f', class: 'c', const: 'v', type: 't' };
const NAMES = Object.fromEntries(Object.entries(KINDS).map(([name, code]) => [code, name]));

function encodeBindings(bindings) {
  const groups = new Map();
  for (const [spec, imported, local, lines, more] of bindings) {
    const entry = [imported, ...(local === imported ? [] : [local]), lines, ...(more ? [more] : [])];
    groups.set(spec, [...(groups.get(spec) ?? []), entry]);
  }
  return [...groups].map(([spec, entries]) => [spec, ...entries]);
}

/** Raw analyzer output → stored record; empty lists are dropped. */
export function record(raw) {
  const s = raw.s.filter((item) => item[4].length).map(([name, kind, line, end, names]) => [name, KINDS[kind], line, end, ...(names.length === 1 && names[0] === name ? [] : [names])]);
  const parts = { s, b: encodeBindings(raw.b), r: raw.r, u: raw.u };
  const out = {};
  for (const key of ['s', 'b', 'r', 'u']) if (parts[key]?.length) out[key] = parts[key];
  return out;
}

function decodeEntry(spec, entry) {
  const named = typeof entry[1] === 'string';
  const [imported, local, lines, more] = named ? entry : [entry[0], entry[0], entry[1], entry[2]];
  return { spec, imported, local, lines, more: more ?? 0 };
}

/** Stored record → objects for the queries. */
export function decode(sym = {}) {
  return {
    exports: (sym.s ?? []).map(([name, kind, line, end, names]) => ({ name, kind: NAMES[kind], line, end, names: names ?? [name] })),
    bindings: (sym.b ?? []).flatMap(([spec, ...entries]) => entries.map((entry) => decodeEntry(spec, entry))),
    reexports: (sym.r ?? []).map(([spec, imported, exported]) => ({ spec, imported, exported })),
    unsure: (sym.u ?? []).map(([reason, spec, line]) => ({ reason, spec, line }))
  };
}

/** Symbol whose body holds `line` (strictly after the declaration line). */
export function enclosing(symbols, line, inclusiveEnd) {
  return (symbols ?? []).find(([, , start, end]) => line > start && (inclusiveEnd ? line <= end : line < end)) ?? null;
}
