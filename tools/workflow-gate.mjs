#!/usr/bin/env node
// Workflow gate: every file in .github/workflows must be YAML that GitHub can
// load.
//
// GitHub rejects an invalid workflow file as a whole, without a run and
// without a failed check: the triggers simply do not exist. That is how the
// v1.6.0 release lost its `workflow_dispatch` (PR #25): a plain scalar
// `description: Tag existente a liberar (ex.: v1.6.0)` holds ": ", which YAML
// reads as a nested mapping ("mapping values are not allowed here"). The CI
// stayed green because nothing parsed the file.
//
// The engine ships no YAML dependency, so this is a targeted lint, not a full
// parser. It covers what a hand-edited workflow actually breaks:
//
//   1. ": " (or a trailing ":") inside an unquoted value, the error above;
//   2. tab indentation, which YAML forbids;
//   3. a file without the `on:` or `jobs:` top-level keys.
//
// Block scalars (`run: |`, `>-`) are skipped: their lines are literal text,
// where ": " is legal. Quoted and flow values (', ", [, {) are left alone.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const KEY_LINE = /^(\s*)(?:-\s+)?([^\s#'"\x7b[][^:#]*?|"[^"]*"|'[^']*'):(?:\s+(.*))?$/;
const BLOCK = /^[|>][-+0-9]*\s*(#.*)?$/;
// First characters that make a value quoted, flow, alias, tag or block scalar.
const NOT_PLAIN = new Set(['\'', '"', '[', '\x7b', '&', '*', '!', '|', '>']);
const indentOf = (line) => line.length - line.trimStart().length;

// Plain value without its trailing comment (" #" starts a comment).
function plainValue(raw) {
  if (!raw || NOT_PLAIN.has(raw[0])) return null;
  return raw.split(/\s#/)[0].trimEnd();
}

function lineErrors(line, number) {
  if (/^ *\t/.test(line)) return [`linha ${number}: indentação com tab`];
  const match = KEY_LINE.exec(line);
  const value = match && plainValue(match[3]);
  if (value && (/:\s/.test(value) || value.endsWith(':'))) {
    return [`linha ${number}: valor sem aspas contém ": " (YAML lê como outro mapa) — use aspas: ${line.trim()}`];
  }
  return [];
}

export function lintWorkflow(text) {
  const errors = [];
  let block = null;
  text.split(/\r?\n/).forEach((line, index) => {
    if (block !== null && (!line.trim() || indentOf(line) > block)) return;
    block = null;
    if (!line.trim() || line.trimStart().startsWith('#')) return;
    errors.push(...lineErrors(line, index + 1));
    const match = KEY_LINE.exec(line);
    if (match && BLOCK.test(match[3] ?? '')) block = indentOf(line);
  });
  for (const key of ['on', 'jobs']) {
    if (!new RegExp(`^["']?${key}["']?:`, 'm').test(text)) errors.push(`chave "${key}:" ausente no nível raiz`);
  }
  return errors;
}

function main(root = process.cwd()) {
  const dir = path.join(root, '.github', 'workflows');
  const files = readdirSync(dir).filter((name) => /\.ya?ml$/.test(name));
  let failed = 0;
  for (const name of files) {
    const errors = lintWorkflow(readFileSync(path.join(dir, name), 'utf8'));
    for (const error of errors) console.error(`${name}: ${error}`);
    failed += errors.length;
  }
  if (failed) {
    console.error(`workflow-gate: ${failed} problema(s) em .github/workflows`);
    process.exit(1);
  }
  console.log(`workflow-gate: ${files.length} workflow(s) válido(s)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
