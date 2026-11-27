import { spawnSync } from 'node:child_process';
import { maskPython } from './analyzers/mask.js';

// Python language for the diff mutants (spec 007, B2), same interface as
// mutation-js.js: comments and string contents are never code (an f-string's
// `{expr}` included: it is never mutated), `and`/`or` and `True`/`False` swap,
// `return x` drops to `None` and `if c:` / `elif c:` becomes `not (c)`. `**`,
// `//`, `->`, `:=` and augmented assignments are tokens of their own, so they
// are never split into a mutable operator.

const TOKEN = /==|!=|<=|>=|->|:=|<<=?|>>=?|\*\*=?|\/\/=?|[+\-*/%@&|^]=|[<>+\-*/]|\b(?:and|or|True|False)\b/y;
// A sign after one of these words is unary (`return -x`, `not -x`, `case -1`).
const UNARY_AFTER = /(?:^|[^\w.])(?:return|not|and|or|if|elif|while|in|is|lambda|yield|else|await|assert|del|case|match)$/;
const COMPILE = "import sys;compile(open(sys.argv[1],'rb').read(),sys.argv[1],'exec')";

function pythonMask(text) {
  const masked = maskPython(text);
  const mask = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) mask[index] = masked[index] === text[index] ? 1 : 0;
  return mask;
}

let python;

/** First of `python3`, `python`, `py -3` that runs Python 3 here, or null. */
export function pythonCommand() {
  if (python !== undefined) return python;
  python = ['python3', 'python', 'py -3'].find((command) => {
    const [exe, ...args] = command.split(' ');
    const probe = spawnSync(exe, [...args, '-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8', timeout: 10_000 });
    return probe.status === 0 && probe.stdout.trim() === '3';
  }) ?? null;
  return python;
}

export const PYTHON = {
  files: /\.py$/, mask: pythonMask, token: TOKEN, operand: /[\w)\]}'"]/, unary: UNARY_AFTER,
  compile: (file) => (pythonCommand() ? `${pythonCommand()} -c "${COMPILE}" "${file}"` : null),
  crash: /\b(?:SyntaxError|IndentationError|TabError|ImportError|ModuleNotFoundError)\b/,
  swap: { and: ['or', 'logical'], or: ['and', 'logical'], True: ['False', 'boolean'], False: ['True', 'boolean'] },
  skip: /^\s*(?:import|from\s+\S+\s+import)\b/, stops: ';', none: 'None',
  head: /(?<=^[ \t]*)(?:el)?if\b[ \t]*/, ends: (text, index) => text[index] === ':' && text[index + 1] !== '=', negate: (condition) => `not (${condition})`
};
