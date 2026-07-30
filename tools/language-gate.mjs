#!/usr/bin/env node
// Language gate: code comments must be in en-US (docs/code-conventions.md in
// the umbrella). Output to the user stays in pt-BR and is NOT checked here.
//
// Mirrored across the repos that have CI. Canonical copy:
// nanoai-flow-community/tools/language-gate.mjs — keep the others in sync.
//
// Design notes, all of them earned by getting it wrong first:
//
//   1. Only COMMENT lines are scanned. A Portuguese string inside a `.js` is
//      often correct: the kernel writes templates (the pre-push hook header,
//      UMBRELLA_MD) into the user's project, and those are output.
//   2. The marker must start the line. A URL inside a template literal contains
//      `//`, and matching it anywhere would flag prose that is not a comment.
//   3. The word list is HIGH-PRECISION only. "so", "e", "a", "no", "de" collide
//      with English and were removed after producing false positives on English
//      comments. Better to miss a Portuguese line than to cry wolf — a noisy
//      gate trains people to ignore it.
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

// Words that essentially never appear in English technical prose. A single hit
// flags the line.
const PORTUGUESE = [
  'não', 'nao', 'são', 'sao', 'está', 'estão', 'já', 'só', 'também', 'tambem',
  'então', 'entao', 'após', 'até', 'três', 'que', 'para', 'com', 'uma', 'quando',
  'porque', 'pelo', 'pela', 'pelos', 'pelas', 'qualquer', 'precisa', 'nenhum',
  'nenhuma', 'cada', 'apenas', 'mesmo', 'sobre', 'sempre', 'seja', 'fica',
  'vira', 'roda', 'escreve', 'grava', 'aponta', 'devolve', 'evita', 'garante',
  'impede', 'exige', 'permite', 'conhece', 'porém', 'porem', 'ainda', 'assim',
  'isso', 'esse', 'essa', 'deste', 'desta', 'quem', 'onde', 'como o', 'como a',
];

// The lookbehind stops domain suffixes from matching the list entry they end
// with — otherwise every URL in a comment would trip the gate.
const WORD = new RegExp(`(?<![.\\w])(${PORTUGUESE.join('|')})(?![\\w])`, 'i');

// Backticked spans are identifiers, literals or words being NAMED — not prose.
// Without this, a comment explaining a Portuguese term flags itself, which is
// how this very file failed on its first run.
const INLINE_CODE = /`[^`]*`/g;

const COMMENT_START = {
  '.js': /^\s*(\/\/|\*|\/\*)/,
  '.mjs': /^\s*(\/\/|\*|\/\*)/,
  '.sql': /^\s*--/,
  '.sh': /^\s*(#|--)/,
};

const SKIP_DIRS = new Set(['node_modules', '.git', 'coverage', 'dist', '.nano', 'examples']);

// Files whose comments are allowed to stay in Portuguese, each with a reason.
// An entry that no longer has Portuguese comments also fails, so the list
// cannot rot into a permanent exemption nobody revisits.
export const ALLOWLIST = {};

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.github') continue;
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (COMMENT_START[path.extname(entry.name)]) out.push(full);
  }
  return out;
}

export async function findPortugueseComments(root) {
  const hits = [];
  for (const file of await walk(root)) {
    const marker = COMMENT_START[path.extname(file)];
    const lines = (await readFile(file, 'utf8')).split(/\r?\n/);
    lines.forEach((line, index) => {
      if (!marker.test(line)) return;
      const match = line.replace(INLINE_CODE, ' ').match(WORD);
      if (match) hits.push({ file: path.relative(root, file).split(path.sep).join('/'), line: index + 1, word: match[1], text: line.trim() });
    });
  }
  return hits;
}

function report(unjustified) {
  process.stderr.write(`\nGATE DE IDIOMA REPROVOU: comentário em português fora da convenção (${unjustified.length})\n\n`);
  for (const hit of unjustified.slice(0, 40)) {
    process.stderr.write(`  ${hit.file}:${hit.line}  ("${hit.word}")\n    ${hit.text.slice(0, 100)}\n`);
  }
  process.stderr.write('\nCódigo em en-US; saída ao usuário em pt-BR. Ver docs/code-conventions.md no umbrella.\n');
}

// An allowlist entry that no longer has a Portuguese comment also fails, so the
// list cannot rot into a permanent exemption nobody revisits.
function staleEntries(hits) {
  return Object.keys(ALLOWLIST).filter((file) => !hits.some((hit) => hit.file === file));
}

async function main() {
  const root = process.argv[2] ?? process.cwd();
  if (!(await stat(root)).isDirectory()) throw new Error(`não é diretório: ${root}`);
  const hits = await findPortugueseComments(root);

  const unjustified = hits.filter((hit) => !(hit.file in ALLOWLIST));
  if (unjustified.length) return void (report(unjustified), process.exitCode = 1);

  const stale = staleEntries(hits);
  if (stale.length) {
    process.stderr.write(`\nEntradas da allowlist sem comentário em português: ${stale.join(', ')}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write('gate de idioma: nenhum comentário em português fora da convenção\n');
}

if (process.argv[1]?.endsWith('language-gate.mjs')) await main();
