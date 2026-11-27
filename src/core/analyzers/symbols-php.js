import { maskPhp } from './mask.js';
import { phpUses } from './imports.js';
import { braceLanguage, statements } from './symbols-brace.js';

// PHP symbols (spec 007, RF-C4-2): top-level functions and classes (also
// interfaces, traits, enums) with their methods and constants; exported = not
// `private`. `use A\B\C [as D]` (lists and groups too) binds the class like
// Java (`C::m` is read as `C.m`). `use function`/`use const` name no file and
// `require`/`include` brings names in unqualified: both are doubts.

const MEMBER_MODS = '(?<mods>(?:(?:public|protected|private|static|final|abstract|readonly)[ \\t]+)*)';
const REQUIRE = /\b(?:require|include)(?:_once)?[ \t]*\(?[ \t]*['"]/g;

function imports(ctx) {
  const bound = [];
  const unsure = [];
  for (const use of phpUses(ctx.code)) {
    ctx.skip.push([use.match.index, use.match.index + use.match[0].length]);
    const short = use.name.split('\\').pop();
    if (use.kind === 'class') bound.push([use.spec, '*', use.alias ?? short, short]);
    else unsure.push([`use-${use.kind}`, null, ctx.line(use.match.index)]);
  }
  for (const { quoted, line } of statements(ctx, REQUIRE)) unsure.push(['wildcard-import', quoted, line]);
  return { bound, unsure };
}

export const PHP = braceLanguage({
  mask: (text) => maskPhp(text).replace(/::/g, ' .'), newline: false, escape: 'instance-use', imports,
  exported: (name, mods) => !/\bprivate\b/.test(mods),
  decls: [
    [/^[ \t]*function[ \t]+&?(?<name>\w+)/gm, 'function', 'top'],
    [/^[ \t]*(?<mods>(?:(?:abstract|final|readonly)[ \t]+)*)(?:class|interface|trait|enum)[ \t]+(?<name>\w+)/gm, 'class', 'top'],
    [new RegExp(`^[ \\t]*${MEMBER_MODS}function[ \\t]+&?(?<name>\\w+)`, 'gm'), 'function', 'member'],
    [new RegExp(`^[ \\t]*${MEMBER_MODS}const[ \\t]+(?:\\w+[ \\t]+)?(?<name>\\w+)(?=[ \\t]*=)`, 'gm'), 'const', 'member']
  ]
});
