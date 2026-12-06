import path from 'node:path';
import { readText } from './fs.js';
import { numericRule, isCodeFile } from './policy.js';
import { analyzeFileFunctions } from './analyzers/index.js';

// The size gates (file and function length) split out of gates.js: they only
// read file contents, so a test of the policy/governance gates no longer pulls
// the function analyzers in through the code graph (spec 006, CA-15).

async function checkFile(root, file, maxFile, maxFn) {
  const text = await readText(file);
  const rel = path.relative(root, file);
  const checks = [];
  const lines = text.split(/\r?\n/).length;
  if (lines > maxFile) checks.push({ name: `file:${rel}`, status: 'failed', message: `${lines} linhas`, confidence: 'exact' });
  for (const fail of analyzeFileFunctions(file, text, maxFn)) checks.push(functionFailure(rel, fail));
  return checks;
}

// The signature uses the function NAME, not the line, so an edit above the
// function does not turn an accepted violation into a new one. `legacy` keeps
// the line-based signature so baselines written before this change are still
// honoured; without it every project would see its accepted exceptions go red
// at once after upgrading. An anonymous function falls back to the line: it is
// the only identity it has.
function functionFailure(rel, fail) {
  return {
    name: `function:${rel}:${fail.name ?? fail.line}`,
    legacy: `function:${rel}:${fail.line}`,
    status: 'failed',
    message: `${fail.length} linhas`,
    line: fail.line,
    confidence: fail.confidence,
    analyzer: fail.analyzer
  };
}

export async function staticChecks(root, quality, listed) {
  const maxFile = numericRule(quality, 'max_file_lines', 300);
  const maxFn = numericRule(quality, 'max_function_lines', 20);
  const files = listed.filter(isCodeFile);
  // Reads overlap; the result keeps the listing order.
  return (await Promise.all(files.map((file) => checkFile(root, file, maxFile, maxFn)))).flat();
}

export function summary(name, checks, prefix) {
  return { name, status: checks.some((check) => check.name.startsWith(prefix) && check.status === 'failed') ? 'failed' : 'passed' };
}
