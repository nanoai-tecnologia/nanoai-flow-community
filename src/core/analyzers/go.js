import { braceFunctionAnalysis } from './shared.js';

const START = /^\s*func\s+(?:\([^)]*\)\s*)?[A-Za-z_]\w*\s*\(/;

export function analyzeGoFunctions(text, limit) {
  return braceFunctionAnalysis(text, limit, START, 'go');
}
