import { braceFunctionAnalysis } from './shared.js';

const START = /\bfunction\s+[A-Za-z_]\w*\s*\(/;

export function analyzePhpFunctions(text, limit) {
  return braceFunctionAnalysis(text, limit, START, 'php');
}
