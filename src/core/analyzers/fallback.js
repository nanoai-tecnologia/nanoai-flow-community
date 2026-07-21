import { braceFunctionAnalysis } from './shared.js';

const START = /(?:\bfunction\s+\w+|=>\s*\{|\bdef\s+\w+|\bfunc\s+\w+)/;

export function analyzeFallbackFunctions(text, limit) {
  return braceFunctionAnalysis(text, limit, START, 'fallback');
}
