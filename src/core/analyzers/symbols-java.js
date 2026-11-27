import { maskC } from './mask.js';
import { braceLanguage, statements } from './symbols-brace.js';

// Java symbols (spec 007, RF-C4-2): top-level types and their members
// (methods, fields, nested types); exported = not `private`. `import a.b.C`
// binds the class (its `C.member` uses and `C` itself; `C` used whole, as in
// `new C()`, may call any instance method: `instance-use`); `import static
// a.b.C.m` binds `m`; wildcards are doubts. Files of the same declared package
// share it (`ns:` edges in imports.js).

// Annotations may precede the modifiers on the same line (`@Override public …`).
const MODS = '(?:@[\\w.]+(?:\\([^)\\n]*\\))?[ \\t]+)*(?<mods>(?:(?:public|protected|private|static|final|abstract|sealed|non-sealed|strictfp|synchronized|native|default|transient|volatile)[ \\t]+)*)';
const TYPE = new RegExp(`^[ \\t]*${MODS}(?:class|interface|enum|record|@interface)[ \\t]+(?<name>\\w+)`, 'gm');
const METHOD = new RegExp(`^[ \\t]*${MODS}(?:<[^>\\n]*>[ \\t]*)?(?:[\\w$.<>\\[\\],? ]*[ \\t>\\]])?(?<name>\\w+)(?=[ \\t]*\\()`, 'gm');
const FIELD = new RegExp(`^[ \\t]*${MODS}[\\w$.<>\\[\\],? ]*[ \\t>\\]](?<name>\\w+)(?=[ \\t]*[=;])`, 'gm');
const IMPORT = /^[ \t]*import[ \t]+(static[ \t]+)?([\w.]+?)(\.\*)?[ \t]*;/gm;

function imports(ctx) {
  const bound = [];
  const unsure = [];
  for (const { match: [, isStatic, name, star], line } of statements(ctx, IMPORT)) {
    const parts = name.split('.');
    const spec = `class:${(isStatic && !star ? parts.slice(0, -1) : parts).join('/')}.java`;
    if (star) unsure.push(['wildcard-import', isStatic ? spec : null, line]);
    else bound.push(isStatic ? [spec, parts.at(-1), parts.at(-1)] : [spec, '*', parts.at(-1), parts.at(-1)]);
  }
  return { bound, unsure };
}

export const JAVA = braceLanguage({
  mask: (text) => maskC(text), newline: false, escape: 'instance-use', imports,
  exported: (name, mods) => !/\bprivate\b/.test(mods),
  decls: [[TYPE, 'class', 'top'], [TYPE, 'class', 'member'], [METHOD, 'function', 'member'], [FIELD, 'const', 'member']]
});
