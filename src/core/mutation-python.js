import { maskPython } from './analyzers/mask.js';

// Python language for the diff mutants (spec 007, B2), same interface as
// mutation-js.js: comments and string contents are never code, `and`/`or`
// and `True`/`False` swap, `return x` drops to `None` and `if c:` / `elif c:`
// becomes `not (c)`. `**`, `//`, `->`, `:=` and augmented assignments are
// tokens of their own, so they are never split into a mutable operator.

const TOKEN = /==|!=|<=|>=|->|:=|<<=?|>>=?|\*\*=?|\/\/=?|[+\-*/%@&|^]=|[<>+\-*/]|\b(?:and|or|True|False)\b/y;
// A sign after one of these words is unary (`return -x`, `not -x`, `in *xs`).
const UNARY_AFTER = /(?:^|[^\w.])(?:return|not|and|or|if|elif|while|in|is|lambda|yield|else|await|assert|del)$/;

function pythonMask(text) {
  const masked = maskPython(text);
  const mask = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) mask[index] = masked[index] === text[index] ? 1 : 0;
  return mask;
}

// `*args`, `-1` and `print(-x)` are unary; an operand (name, number, closing
// bracket or string) before the sign makes it arithmetic.
function binary(text, index) {
  const before = text.slice(Math.max(0, index - 40), index).trimEnd();
  return /[\w)\]}'"]$/.test(before) && !UNARY_AFTER.test(before);
}

export const PYTHON = {
  files: /\.py$/, mask: pythonMask, token: TOKEN, binary,
  swap: { and: ['or', 'logical'], or: ['and', 'logical'], True: ['False', 'boolean'], False: ['True', 'boolean'] },
  skip: /^\s*(?:import|from\s+\S+\s+import)\b/, stops: ';', none: 'None',
  head: /(?<=^[ \t]*)(?:el)?if\b[ \t]*/, ends: (text, index) => text[index] === ':' && text[index + 1] !== '=', negate: (condition) => `not (${condition})`
};
