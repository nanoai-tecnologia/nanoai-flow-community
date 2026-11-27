import path from 'node:path';
import { jsSymbols, jsCode } from './symbols-js.js';
import { pySymbols, pyCode } from './symbols-py.js';
import { GO } from './symbols-go.js';
import { JAVA } from './symbols-java.js';
import { PHP } from './symbols-php.js';
import { nameOffsets, record } from './symbol-common.js';

// Symbol analyzers per language (spec 007, C4): each one is `{ symbols, code,
// inclusive? }` — raw symbols of a text, its masked code with a line lookup,
// and whether a body's last line is code (Python) rather than a closing `}`.
// A file of any other language carries no `sym`; every symbol query on it
// answers with the file fallback (RF-C4-8).

const JS = { symbols: jsSymbols, code: jsCode };
const LANGUAGES = new Map([
  ...['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].map((ext) => [ext, JS]),
  ['.py', { symbols: pySymbols, code: pyCode, inclusive: true }], ['.go', GO], ['.java', JAVA], ['.php', PHP]
]);
const language = (file) => LANGUAGES.get(path.extname(file).toLowerCase()) ?? null;

export const supportsSymbols = (file) => language(file) !== null;

/** Brace languages close a body on the `}` line; Python's last body line is code. */
export const inclusiveEnd = (file) => language(file)?.inclusive === true;

/** Every top-level declaration, binding, re-export and doubt (not stored). */
export function rawSymbols(file, text) {
  return language(file)?.symbols(text, file);
}

/** What graph.json keeps per node (see symbol-common.js). */
export function extractSymbols(file, text) {
  const raw = rawSymbols(file, text);
  return raw ? record(raw) : undefined;
}

// Import/export statements are not "uses" of a local symbol: they name it
// without running it (`export default name;` and CommonJS export lines included).
const STATEMENT = /^\s*(?:import\b|export\s*[{*]|export\s+default\s+[\w$]+\s*;?\s*$|from\s+\S+\s+import\b|module\.exports\b|exports\.[\w$]+\s*=)/;

function statementLines(code) {
  const lines = new Set();
  code.split('\n').forEach((line, index) => {
    if (STATEMENT.test(line)) lines.add(index + 1);
  });
  return lines;
}

/**
 * Query-time view of one file: its symbols and the lines where each local name
 * is referenced (outside import/export statements and CommonJS export lists).
 */
export function localView(file, text) {
  const lang = language(file);
  if (!lang) return null;
  const ctx = lang.code(text);
  const raw = lang.symbols(text, file);
  const statements = new Set([...statementLines(ctx.code), ...(raw.quiet ?? [])]);
  // A member (`Class.member`) is referenced by its own name inside the file.
  const refs = (name) => [...new Set(nameOffsets(ctx.code, name.slice(name.lastIndexOf('.') + 1)).map(ctx.line))].filter((line) => !statements.has(line)).sort((a, b) => a - b);
  return { symbols: raw.s, refs, inclusive: lang.inclusive === true };
}
