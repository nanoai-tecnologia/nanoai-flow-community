import path from 'node:path';
import { analyzeJavaScriptFunctions } from './javascript.js';
import { analyzePythonFunctions } from './python.js';
import { analyzePhpFunctions } from './php.js';
import { analyzeGoFunctions } from './go.js';
import { analyzeJavaFunctions } from './java.js';
import { analyzeFallbackFunctions } from './fallback.js';

const ANALYZERS = new Map([
  ['.js', analyzeJavaScriptFunctions], ['.jsx', analyzeJavaScriptFunctions],
  ['.ts', analyzeJavaScriptFunctions], ['.tsx', analyzeJavaScriptFunctions],
  ['.mjs', analyzeJavaScriptFunctions], ['.cjs', analyzeJavaScriptFunctions],
  ['.py', analyzePythonFunctions], ['.php', analyzePhpFunctions],
  ['.go', analyzeGoFunctions], ['.java', analyzeJavaFunctions]
]);

export function analyzeFileFunctions(file, text, limit) {
  const analyzer = ANALYZERS.get(path.extname(file).toLowerCase()) ?? analyzeFallbackFunctions;
  return analyzer(text, limit);
}
