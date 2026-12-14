import { createHash } from 'node:crypto';
import { maskedLines } from './code-metrics.js';
import { blocks } from './duplication.js';

// Per-file maintainability metrics for QG-06: cognitive complexity, a
// Maintainability Index (SEI formula with a simplified Halstead volume) and
// internal block duplication. Deterministic and offline — regex over masked
// code, no parser, no LLM. Higher `mi` = more maintainable; higher `cognitive`
// and `dup` = worse. The gate compares these, per file, against the file's last
// recorded value, so a change can only be judged a regression, never an absolute.

const DECISION = /&&|\|\||\?\?|\bif\b|\belif\b|\belsif\b|\bfor\b|\bforeach\b|\bwhile\b|\bcase\b|\bwhen\b|\bcatch\b|\bexcept\b|\brescue\b/g;
const OPERAND = /[A-Za-z_$][\w$]*|\d+(?:\.\d+)?/g;
const OPERATOR = /[+\-*/%=<>!&|^~?:.,;(){}[\]]/g;

function significantCount(masked) {
  return masked.filter((line) => /[A-Za-z0-9]/.test(line) && !/^[\s{}()[\];,.]*$/.test(line)).length;
}

// Cognitive complexity: each branch weighted by the block nesting it sits in
// (brace depth before the line's own opener), so deep logic costs more.
function cognitive(masked) {
  let depth = 0;
  let score = 0;
  for (const line of masked) {
    score += (line.match(DECISION)?.length ?? 0) * (1 + Math.max(0, depth));
    depth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
    if (depth < 0) depth = 0;
  }
  return score;
}

// Simplified Halstead volume: V = N * log2(n), N total tokens, n distinct.
function halsteadVolume(code) {
  const operands = code.match(OPERAND) ?? [];
  const operators = code.match(OPERATOR) ?? [];
  const length = operands.length + operators.length;
  const vocab = new Set(operands).size + new Set(operators).size;
  return length && vocab ? length * Math.log2(vocab) : 0;
}

const round = (value) => Number(value.toFixed(1));

// SEI Maintainability Index, clamped to 0..100.
function maintainabilityIndex(volume, cyclomatic, loc) {
  const raw = 171 - 5.2 * Math.log(volume || 1) - 0.23 * cyclomatic - 16.2 * Math.log(loc || 1);
  return round(Math.max(0, Math.min(100, (raw * 100) / 171)));
}

function internalDuplication(masked) {
  const counts = new Map();
  for (const block of blocks(masked, 6)) counts.set(block.hash, (counts.get(block.hash) ?? 0) + 1);
  return [...counts.values()].filter((count) => count > 1).length;
}

export function fileMetrics(text) {
  const masked = maskedLines(text);
  const code = masked.join('\n');
  const loc = significantCount(masked);
  const cyclomatic = 1 + (code.match(DECISION)?.length ?? 0);
  return { loc, cognitive: cognitive(masked), mi: maintainabilityIndex(halsteadVolume(code), cyclomatic, loc), dup: internalDuplication(masked) };
}

// A changed file regressed when complexity or duplication rose, or MI fell.
export function regressed(before, after) {
  const worse = [];
  if (after.cognitive > before.cognitive) worse.push(`cognitive ${before.cognitive}→${after.cognitive}`);
  if (after.dup > before.dup) worse.push(`duplicação ${before.dup}→${after.dup}`);
  if (after.mi < before.mi) worse.push(`MI ${before.mi}→${after.mi}`);
  return worse;
}

export const metricsDigest = (files) => createHash('sha256').update(JSON.stringify(files)).digest('hex');
