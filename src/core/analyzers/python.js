import { indentationFunctionAnalysis } from './shared.js';

const START = /^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(/;

export function analyzePythonFunctions(text, limit) {
  return indentationFunctionAnalysis(text, limit, START, 'python');
}
