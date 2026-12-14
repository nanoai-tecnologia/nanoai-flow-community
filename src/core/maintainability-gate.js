import { readQuality, isCodeFile } from './policy.js';
import { taskDiff, currentContent } from './diff.js';
import { readReceipts } from './receipt-store.js';
import { fileMetrics, regressed, metricsDigest } from './maintainability.js';

// QG-06 — quality:maintainability. Records cognitive complexity, Maintainability
// Index and internal duplication per changed file in the receipt, and fails
// (enforce) when a changed file is WORSE than its own last recorded value — a
// relative regression, never an absolute threshold, so a single metric is never
// treated as proof of quality. Opt-in: silent until quality.yml declares the
// rule. The baseline is the receipt history itself (the versioned store).

// Latest metrics recorded per file across the receipt history (ascending ids).
export function receiptBaseline(receipts) {
  const baseline = new Map();
  for (const receipt of receipts) {
    const files = receipt?.intoto?.maintainability?.files;
    if (files) for (const [path, metrics] of Object.entries(files)) baseline.set(path, metrics);
  }
  return baseline;
}

async function changedMetrics(root, diff) {
  const files = {};
  for (const file of diff.files) {
    if (!isCodeFile(file.path) || file.status === 'D') continue;
    const text = await currentContent(root, file.path);
    if (text !== null) files[file.path] = fileMetrics(text);
  }
  return files;
}

function regressions(files, baseline) {
  const out = [];
  for (const [path, after] of Object.entries(files)) {
    const before = baseline.get(path);
    if (!before) continue;
    const worse = regressed(before, after);
    if (worse.length) out.push({ file: path, worse, fix: `${path}: manutenibilidade piorou (${worse.join(', ')}) — refatore ou aceite com novo baseline` });
  }
  return out;
}

export async function maintainabilityGate(root, options = {}) {
  const rule = (await readQuality(root))?.rules?.maintainability;
  if (!rule || !(rule.enabled ?? true)) return null;
  const mode = rule.mode === 'enforce' ? 'enforce' : 'advisory';
  const diff = await taskDiff(root, options.base, options.memo);
  if (!diff) return { name: 'quality:maintainability', mode, status: 'passed', message: 'sem git ou sem base: diff não medido' };
  const files = await changedMetrics(root, diff);
  const snapshot = { files, digest: metricsDigest(files) };
  const violations = regressions(files, receiptBaseline(await readReceipts(root)));
  if (mode === 'advisory') return { name: 'quality:maintainability', mode: 'advisory', status: 'passed', snapshot, advisories: violations };
  const gate = { name: 'quality:maintainability', mode: 'enforce', status: violations.length ? 'failed' : 'passed', snapshot, violations };
  return violations.length ? { ...gate, fix: violations.slice(0, 3).map((item) => item.fix) } : gate;
}
