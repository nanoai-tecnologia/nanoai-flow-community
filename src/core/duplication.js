import { createHash } from 'node:crypto';
import { maskedLines } from './code-metrics.js';

// Block-duplication and reuse signals for the change gate (QG-03). Deterministic
// and offline: normalize masked lines, hash sliding windows of significant lines,
// and a window whose hash appears at two different locations is a clone. "Reuse"
// counts calls in the added code to symbols the project already defines, the
// opposite of the write-only pattern (GitClear: duplication up, reuse down).

const hash = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16);

// Lines that carry real tokens; pure punctuation (`}`, `);`) never anchors a clone.
export function significantLines(masked) {
  const out = [];
  masked.forEach((raw, index) => {
    const norm = raw.replace(/\s+/g, ' ').trim();
    if (norm.length >= 4 && /[A-Za-z0-9]/.test(norm) && !/^[{}()[\];,.]+$/.test(norm)) out.push({ norm, line: index + 1 });
  });
  return out;
}

// Hashed windows of `size` consecutive significant lines: [{ hash, startLine, endLine }].
export function blocks(masked, size) {
  const sig = significantLines(masked);
  const out = [];
  for (let i = 0; i + size <= sig.length; i += 1) {
    const slice = sig.slice(i, i + size);
    out.push({ hash: hash(slice.map((item) => item.norm).join('\n')), startLine: slice[0].line, endLine: slice[size - 1].line });
  }
  return out;
}

// Index hash → occurrences [{ file, startLine }] over every file's text.
export function blockIndex(files, size) {
  const index = new Map();
  for (const { file, text } of files) {
    for (const block of blocks(maskedLines(text), size)) {
      if (!index.has(block.hash)) index.set(block.hash, []);
      index.get(block.hash).push({ file, startLine: block.startLine });
    }
  }
  return index;
}

const overlapsAdded = (block, addedSet) => {
  for (let line = block.startLine; line <= block.endLine; line += 1) if (addedSet.has(line)) return true;
  return false;
};

// Clones a change introduces: windows of `file` that also live elsewhere and
// overlap an added line. `addedSet` null = treat the whole file as new.
export function clonesInChange(file, text, size, index, addedSet) {
  const seen = new Set();
  const out = [];
  for (const block of blocks(maskedLines(text), size)) {
    if (addedSet && !overlapsAdded(block, addedSet)) continue;
    const elsewhere = (index.get(block.hash) ?? []).filter((at) => at.file !== file || at.startLine !== block.startLine);
    if (!elsewhere.length || seen.has(block.hash)) continue;
    seen.add(block.hash);
    out.push({ file, startLine: block.startLine, endLine: block.endLine, duplicatedAt: elsewhere.slice(0, 3) });
  }
  return out;
}

// Names the project already defines (functions, classes, const bindings).
const DEFINE = /\b(?:function|class|def|func|fn)\s+([A-Za-z_$][\w$]*)|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g;

export function definedSymbols(files) {
  const names = new Set();
  for (const { text } of files) {
    for (const match of String(text).matchAll(DEFINE)) names.add(match[1] ?? match[2]);
  }
  return names;
}

const CALL = /([A-Za-z_$][\w$]*)\s*\(/g;
// A new *callable* definition (keyword declaration or an arrow assigned to a
// binding): what the write-only pattern produces instead of reusing existing code.
const NEW_DEF = /\b(?:function|class|def|func|fn)\s+[A-Za-z_$]|\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/;

// Reuse of existing symbols vs. new callable definitions in the added lines.
export function reuseSignal(addedTexts, defined) {
  let reuseCalls = 0;
  let newDefs = 0;
  for (const text of addedTexts) {
    for (const match of String(text).matchAll(CALL)) if (defined.has(match[1])) reuseCalls += 1;
    if (NEW_DEF.test(text)) newDefs += 1;
  }
  return { reuseCalls, newDefs };
}
