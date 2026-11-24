import path from 'node:path';
import { jsSymbols, jsCode } from './symbols-js.js';
import { pySymbols, pyCode } from './symbols-py.js';
import { nameOffsets, record } from './symbol-common.js';

// Symbol analyzers per language (spec 007, C4). JS/TS and Python are
// supported; PHP, Go and Java are explicitly not (RF-C4-2): their nodes carry
// no `sym` and every symbol query answers with the file fallback.

const JS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const language = (file) => (JS.has(path.extname(file).toLowerCase()) ? 'js' : path.extname(file).toLowerCase() === '.py' ? 'py' : null);

export const supportsSymbols = (file) => language(file) !== null;

/** Brace languages close a body on the `}` line; Python's last body line is code. */
export const inclusiveEnd = (file) => language(file) === 'py';

/** Every top-level declaration, binding, re-export and doubt (not stored). */
export function rawSymbols(file, text) {
  const lang = language(file);
  if (lang === 'js') return jsSymbols(text);
  if (lang === 'py') return pySymbols(text, file);
  return undefined;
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
 * Query-time view of one file: its top-level symbols and the lines where each
 * local name is referenced (outside import/export statements).
 */
export function localView(file, text) {
  const lang = language(file);
  if (!lang) return null;
  const ctx = lang === 'js' ? jsCode(text) : pyCode(text);
  const symbols = rawSymbols(file, text).s;
  const statements = statementLines(ctx.code);
  const refs = (name) => [...new Set(nameOffsets(ctx.code, name).map(ctx.line))].filter((line) => !statements.has(line)).sort((a, b) => a - b);
  return { symbols, refs, inclusive: lang === 'py' };
}
