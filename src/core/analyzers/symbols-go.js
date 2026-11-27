import { maskC } from './mask.js';
import { braceLanguage, statements } from './symbols-brace.js';

// Go symbols (spec 007, RF-C4-2): top-level `func` (a method is
// `Type.Method`), `type`, `var` and `const`, grouped ones (`var ( … )`)
// included; exported = capitalized. Files of the same directory share the
// package (`pkg:` edges in imports.js). An import
// binds the package name (or its alias) and records `pkg.Name` uses; a dot
// import is a doubt (its names are used unqualified).

const IMPORT = /^import[ \t]*(?:\([^)]*\)|[^\n]*)/gm;
const SPEC = /(?:([\w.]+)[ \t]+)?"( *)"/g;
const packageName = (spec) => spec.split('/').filter((part) => !/^v\d+$/.test(part)).pop();

function imports(ctx) {
  const bound = [];
  const unsure = [];
  for (const { match, line } of statements(ctx, IMPORT)) {
    for (const spec of match[0].matchAll(SPEC)) {
      const start = match.index + spec.index + spec[0].length - spec[2].length - 1;
      const target = `go:${ctx.text.slice(start, start + spec[2].length)}`;
      if (spec[1] === '.') unsure.push(['wildcard-import', target, line]);
      else if (spec[1] !== '_') bound.push([target, '*', spec[1] ?? packageName(target)]);
    }
  }
  return { bound, unsure };
}

export const GO = braceLanguage({
  mask: (text) => maskC(text), newline: true, escape: 'namespace-escape', imports,
  exported: (name) => /^[A-Z]/.test(name),
  decls: [
    [/^func[ \t]+(?:\((?:\w+[ \t]+)?\*?(?<recv>\w+)(?:\[[^\]]*\])?\)[ \t]*)?(?<name>\w+)/gm, 'function', 'top'],
    [/^type[ \t]+(?<name>\w+)/gm, 'type', 'top'],
    [/^(?:var|const)[ \t]+(?<name>\w+)/gm, 'const', 'top'],
    [/^(?<group>var|const|type)[ \t]*(?=\()/gm, 'group', 'top'],
    [/^[ \t]+(?<name>\w+)/gm, 'const', 'member']
  ]
});
