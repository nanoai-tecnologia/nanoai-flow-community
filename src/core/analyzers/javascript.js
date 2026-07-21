import { braceFunctionAnalysis } from './shared.js';

const DECLARED = /\bfunction\s+[A-Za-z_$][\w$]*/;
const ARROW_BLOCK = /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=.*=>\s*\{/;
const METHOD = /^\s*(?!(?:if|for|while|switch|catch|with)\b)(?:async\s+)?[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{/;
const START = { test: (line) => DECLARED.test(line) || ARROW_BLOCK.test(line) || METHOD.test(line) };

export function analyzeJavaScriptFunctions(text, limit) {
  return braceFunctionAnalysis(text, limit, START, 'javascript-typescript');
}
