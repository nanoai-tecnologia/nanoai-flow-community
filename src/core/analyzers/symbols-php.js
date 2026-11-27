import { maskC } from './mask.js';
import { braceLanguage, statements } from './symbols-brace.js';

// PHP symbols (spec 007, RF-C4-2): top-level functions and classes (also
// interfaces, traits, enums) with their methods and constants; exported = not
// `private`. `use A\B\C [as D]` binds the class like Java (`C::m` is read as
// `C.m`); a `require`/`include` brings names in unqualified, so it is a doubt.

const MEMBER_MODS = '(?<mods>(?:(?:public|protected|private|static|final|abstract|readonly)[ \\t]+)*)';
const USE = /^[ \t]*use[ \t]+([\w\\]+)(?:[ \t]+as[ \t]+(\w+))?[ \t]*;/gm;
const REQUIRE = /\b(?:require|include)(?:_once)?[ \t]*\(?[ \t]*['"]/g;

function imports(ctx) {
  const bound = statements(ctx, USE).map(({ match: [, name, alias] }) => {
    const short = name.split('\\').pop();
    return [`class:${name.replace(/\\/g, '/')}.php`, '*', alias ?? short, short];
  });
  const unsure = statements(ctx, REQUIRE).map(({ quoted, line }) => ['wildcard-import', quoted, line]);
  return { bound, unsure };
}

export const PHP = braceLanguage({
  mask: (text) => maskC(text, true).replace(/::/g, ' .'), newline: false, escape: 'instance-use', imports,
  exported: (name, mods) => !/\bprivate\b/.test(mods),
  decls: [
    [/^[ \t]*function[ \t]+&?(?<name>\w+)/gm, 'function', 'top'],
    [/^[ \t]*(?<mods>(?:(?:abstract|final|readonly)[ \t]+)*)(?:class|interface|trait|enum)[ \t]+(?<name>\w+)/gm, 'class', 'top'],
    [new RegExp(`^[ \\t]*${MEMBER_MODS}function[ \\t]+&?(?<name>\\w+)`, 'gm'), 'function', 'member'],
    [new RegExp(`^[ \\t]*${MEMBER_MODS}const[ \\t]+(?:\\w+[ \\t]+)?(?<name>\\w+)(?=[ \\t]*=)`, 'gm'), 'const', 'member']
  ]
});
