import path from 'node:path';
import { readText, writeText, exists } from './fs.js';

const BASELINE_PATH = (root) => path.join(root, '.nano', 'baseline.json');

export function violationSignatures(checks) {
  const signatures = [];
  for (const check of checks) {
    if (check.name.startsWith('file:') || check.name.startsWith('function:')) {
      if (check.status === 'failed') signatures.push(check.name);
    }
    for (const finding of check.findings ?? []) {
      signatures.push(`${check.name}|${finding.file}|${finding.rule ?? finding.error ?? ''}`);
    }
  }
  return signatures;
}

export async function readBaseline(root) {
  const file = BASELINE_PATH(root);
  if (!(await exists(file))) return null;
  const data = JSON.parse(await readText(file));
  return new Set(data.accepted ?? []);
}

export async function writeBaseline(root, signatures) {
  const data = { createdAt: new Date().toISOString(), accepted: [...new Set(signatures)].sort() };
  await writeText(BASELINE_PATH(root), JSON.stringify(data, null, 2));
  return { file: BASELINE_PATH(root), count: data.accepted.length };
}

function findingSignature(name, finding) {
  return `${name}|${finding.file}|${finding.rule ?? finding.error ?? ''}`;
}

function filterFindings(check, baseline) {
  const remaining = (check.findings ?? []).filter((f) => !baseline.has(findingSignature(check.name, f)));
  const suppressed = (check.findings ?? []).length - remaining.length;
  if (!remaining.length && suppressed) return { ...check, status: 'passed', findings: [], baselined: suppressed };
  return { ...check, findings: remaining };
}

export function applyBaseline(checks, baseline) {
  if (!baseline) return checks;
  return checks.map((check) => {
    if ((check.name.startsWith('file:') || check.name.startsWith('function:')) && baseline.has(check.name)) {
      return { ...check, status: 'passed', baselined: true };
    }
    if (check.findings) return filterFindings(check, baseline);
    return check;
  });
}
