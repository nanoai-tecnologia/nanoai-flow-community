import path from 'node:path';

// Import edges per language (spec 006 front 3). Each extractor returns RAW
// specifiers as written in the source; graph.js resolves them against the set
// of files it knows. Regex over source, like the function analyzers: good enough
// for "who imports whom", zero dependencies, no parser per language.

const JS_PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g
];

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
}

function collect(text, patterns) {
  const found = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

// A test that spawns `bin/cli.js` or a script by path never imports it, so a
// string literal naming a code file is an edge too (`ref:`). graph.js only
// keeps it when the name points at exactly one known file.
const PATH_LITERAL = /['"`]([\w@/.-][\w./@-]*\.(?:m|c)?[jt]sx?)['"`]/g;

function javascriptImports(text) {
  const code = stripComments(text);
  const relative = collect(code, JS_PATTERNS).filter((spec) => spec.startsWith('.'));
  const literals = collect(code, [PATH_LITERAL]).map((spec) => spec.replace(/^(\.\.?\/)+/, '')).filter((spec) => spec && !spec.includes('*')).map((spec) => `ref:${spec}`);
  return [...relative, ...literals];
}

function pythonImports(text) {
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const from = line.match(/^\s*from\s+(\.*[\w.]*)\s+import\s+(.+)$/);
    if (from) {
      const names = from[2].replace(/[()]/g, '').split(',').map((name) => name.trim().split(/\s+/)[0]).filter(Boolean);
      found.push(from[1], ...names.map((name) => `${from[1]}${from[1].endsWith('.') ? '' : '.'}${name}`));
      continue;
    }
    const plain = line.match(/^\s*import\s+(.+)$/);
    if (plain) found.push(...plain[1].split(',').map((name) => name.trim().split(/\s+/)[0]).filter(Boolean));
  }
  return found.map((spec) => `py:${spec}`);
}

function phpImports(text) {
  const includes = collect(text, [/\b(?:require|include)(?:_once)?\s*\(?\s*['"]([^'"]+)['"]/g]);
  const uses = collect(text, [/^\s*use\s+([\w\\]+)(?:\s+as\s+\w+)?\s*;/gm]).map((name) => `class:${name.replace(/\\/g, '/')}.php`);
  return [...includes, ...uses];
}

function goImports(text) {
  const block = text.match(/\bimport\s*\(([\s\S]*?)\)/)?.[1] ?? '';
  const single = collect(text, [/^\s*import\s+(?:\w+\s+)?"([^"]+)"/gm]);
  return [...collect(block, [/"([^"]+)"/g]), ...single].map((spec) => `go:${spec}`);
}

// `import static a.b.C.m` and `import static a.b.C.*` depend on class C; a
// package wildcard names no file.
function javaImports(text) {
  return [...text.matchAll(/^\s*import\s+(static\s+)?([\w.]+?)(\.\*)?\s*;/gm)]
    .filter(([, isStatic, , star]) => isStatic || !star)
    .map(([, isStatic, name, star]) => (isStatic && !star ? name.replace(/\.\w+$/, '') : name))
    .map((name) => `class:${name.replace(/\./g, '/')}.java`);
}

const EXTRACTORS = new Map([
  ['.js', javascriptImports], ['.jsx', javascriptImports], ['.ts', javascriptImports], ['.tsx', javascriptImports],
  ['.mjs', javascriptImports], ['.cjs', javascriptImports], ['.py', pythonImports], ['.php', phpImports],
  ['.go', goImports], ['.java', javaImports]
]);

export function supportsImports(file) {
  return EXTRACTORS.has(path.extname(file).toLowerCase());
}

export function extractImports(file, text) {
  const extractor = EXTRACTORS.get(path.extname(file).toLowerCase());
  return extractor ? [...new Set(extractor(text))].sort() : [];
}

const EXPORT_PATTERNS = {
  js: [/^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm, /^\s*export\s*\{([^}]+)\}/gm],
  other: [/^(?:def|class|func|function)\s+([A-Za-z_]\w*)/gm, /^\s*(?:public\s+)?(?:final\s+)?(?:class|interface|enum)\s+([A-Za-z_]\w*)/gm]
};

// Public symbols for the ranked repository map.
export function extractExports(file, text) {
  const js = /\.(m|c)?[jt]sx?$/.test(file);
  const raw = collect(text, js ? EXPORT_PATTERNS.js : EXPORT_PATTERNS.other);
  const names = raw.flatMap((item) => item.split(',').map((name) => name.trim().split(/\s+as\s+/).pop().trim()));
  return [...new Set(names.filter((name) => /^[A-Za-z_$][\w$]*$/.test(name)))];
}
