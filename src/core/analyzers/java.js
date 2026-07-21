import { braceFunctionAnalysis } from './shared.js';

const START = /^\s*(?:(?:public|protected|private|static|final|synchronized|native|abstract)\s+)+(?:[\w<>\[\],.?]+\s+)+[A-Za-z_]\w*\s*\([^;]*\)\s*(?:throws\s+[\w.,\s]+)?\{/;

export function analyzeJavaFunctions(text, limit) {
  return braceFunctionAnalysis(text, limit, START, 'java');
}
