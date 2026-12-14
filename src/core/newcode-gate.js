import { readQuality, isCodeFile } from './policy.js';
import { taskDiff, currentContent, addedLinesWithNumbers } from './diff.js';
import { analyzeFileFunctions } from './analyzers/index.js';
import { maskedLines, decisionCount, reliabilityFindings } from './code-metrics.js';

// QG-01 — quality:new-code. A deterministic gate on the lines the task touched
// (Sonar "new code"): cyclomatic complexity per touched function and reliability
// smells in the added lines. Opt-in: emits nothing until quality.yml declares a
// `new_code` rule. Advisory by default, `mode: enforce` fails the check. Never
// judges the legacy tree, only what the change introduced, so day one is clean.

function parseRule(rule) {
  return {
    mode: rule?.mode === 'enforce' ? 'enforce' : 'advisory',
    maxComplexity: Number.isFinite(rule?.max_complexity) ? rule.max_complexity : 15,
    reliability: rule?.reliability !== false
  };
}

async function addedForFile(root, diff, file) {
  if (file.status === 'A') {
    const text = (await currentContent(root, file.path)) ?? '';
    return { text, added: text.split(/\r?\n/).map((t, i) => ({ line: i + 1, text: t })) };
  }
  const [text, added] = await Promise.all([currentContent(root, file.path), addedLinesWithNumbers(root, diff.base, file.path)]);
  return { text: text ?? '', added };
}

// Max complexity among the current functions the change touched.
function touchedComplexity(file, text, addedSet) {
  const lines = maskedLines(text);
  let worst = null;
  for (const fn of analyzeFileFunctions(file, text, 0)) {
    const end = fn.line + fn.length - 1;
    let touched = false;
    for (let line = fn.line; line <= end && !touched; line += 1) touched = addedSet.has(line);
    if (!touched) continue;
    const value = 1 + decisionCount(lines.slice(fn.line - 1, end));
    if (!worst || value > worst.value) worst = { fn: fn.name ?? `L${fn.line}`, line: fn.line, value };
  }
  return worst;
}

async function fileViolations(root, diff, file, policy) {
  if (!isCodeFile(file.path) || file.status === 'D') return { violations: [], worst: null };
  const { text, added } = await addedForFile(root, diff, file);
  const addedSet = new Set(added.map((item) => item.line));
  const worst = touchedComplexity(file.path, text, addedSet);
  const violations = [];
  if (worst && worst.value > policy.maxComplexity) violations.push({ rule: 'complexity', file: file.path, fn: worst.fn, line: worst.line, value: worst.value, limit: policy.maxComplexity, fix: `${file.path}:${worst.fn}: complexidade ${worst.value} > ${policy.maxComplexity} — extraia funções` });
  if (policy.reliability) for (const found of reliabilityFindings(added)) violations.push({ rule: found.rule, file: file.path, line: found.line, fix: `${file.path}:${found.line}: ${found.hint}` });
  return { violations, worst };
}

export async function newCodeGate(root, options = {}) {
  const rule = (await readQuality(root))?.rules?.new_code;
  if (!rule || !(rule.enabled ?? true)) return null;
  const policy = parseRule(rule);
  const diff = await taskDiff(root, options.base, options.memo);
  const violations = [];
  let maxComplexity = 0;
  for (const file of diff?.files ?? []) {
    const result = await fileViolations(root, diff, file, policy);
    violations.push(...result.violations);
    if (result.worst) maxComplexity = Math.max(maxComplexity, result.worst.value);
  }
  const metrics = { maxComplexity, limit: policy.maxComplexity };
  if (policy.mode === 'advisory') return { name: 'quality:new-code', mode: 'advisory', status: 'passed', metrics, advisories: violations };
  const gate = { name: 'quality:new-code', mode: 'enforce', status: violations.length ? 'failed' : 'passed', metrics, violations };
  return violations.length ? { ...gate, fix: violations.slice(0, 3).map((item) => item.fix) } : gate;
}
