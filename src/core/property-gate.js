import path from 'node:path';
import { readQuality, isCodeFile } from './policy.js';
import { taskDiff } from './diff.js';
import { matchesAny } from './scope.js';
import { analyzableFiles } from './sources.js';
import { listCommands } from './commands.js';
import { runCommand } from './runner.js';

// QG-04 — quality:property-based. Opt-in gate for property-based / metamorphic
// tests on the critical path (parsers, calculations, APIs): catches the ~30% of
// changes that pass unit tests but violate an invariant. Opt-in by cost — it
// only acts when a file under `critical_paths` changed, and it only runs the
// (expensive) property command then. Advisory by default; `mode: enforce` fails.
// Deterministic orchestration: it checks that a property test covers each
// touched critical file and runs the project's own property command as evidence.

function parseRule(rule) {
  return {
    mode: rule?.mode === 'enforce' ? 'enforce' : 'advisory',
    critical: Array.isArray(rule?.critical_paths) ? rule.critical_paths : [],
    testGlobs: Array.isArray(rule?.test_globs) ? rule.test_globs : ['**/*.prop.*', '**/*.property.*', '**/*.metamorphic.*'],
    command: typeof rule?.command === 'string' ? rule.command : null
  };
}

const baseName = (rel) => path.basename(rel).replace(/\.[^.]+$/, '').toLowerCase();

async function propertyTests(root, globs) {
  const files = await analyzableFiles(root);
  return files.map((file) => path.relative(root, file)).filter((rel) => matchesAny(rel, globs));
}

// A touched critical file lacks a property test when no property test's filename
// references its module name.
function missingCoverage(changed, tests) {
  const names = tests.map((rel) => path.basename(rel).toLowerCase());
  const out = [];
  for (const file of changed) {
    const stem = baseName(file);
    if (stem.length >= 3 && !names.some((name) => name.includes(stem))) {
      out.push({ rule: 'missing-property-test', file, fix: `${file}: caminho crítico sem teste property/metamorphic — adicione um (ex.: ${stem}.prop.js)` });
    }
  }
  return out;
}

async function runEvidence(root, policy, options, findings) {
  if (!policy.command || options.skipProjectCommands) return null;
  if (!(await listCommands(root))[policy.command]) {
    findings.push({ rule: 'property-command-missing', file: '.nano/commands.yml', fix: `comando "${policy.command}" não está no catálogo` });
    return null;
  }
  const result = await runCommand(root, policy.command, { memo: options.memo });
  if (!result.ok) findings.push({ rule: 'property-command-failed', file: policy.command, fix: `comando property "${policy.command}" falhou (exit ${result.code}) — propriedade violada` });
  return { command: policy.command, ok: result.ok, code: result.code };
}

export async function propertyGate(root, options = {}) {
  const rule = (await readQuality(root))?.rules?.property_based;
  if (!rule || !(rule.enabled ?? true)) return null;
  const policy = parseRule(rule);
  const diff = await taskDiff(root, options.base, options.memo);
  const changed = (diff?.files ?? []).filter((file) => isCodeFile(file.path) && file.status !== 'D' && matchesAny(file.path, policy.critical)).map((file) => file.path);
  const findings = [];
  let evidence = null;
  if (changed.length) {
    findings.push(...missingCoverage(changed, await propertyTests(root, policy.testGlobs)));
    evidence = await runEvidence(root, policy, options, findings);
  }
  const base = { name: 'quality:property-based', mode: policy.mode, critical: changed.length, ...(evidence ? { evidence } : {}) };
  if (policy.mode === 'advisory') return { ...base, status: 'passed', advisories: findings };
  const gate = { ...base, status: findings.length ? 'failed' : 'passed', violations: findings };
  return findings.length ? { ...gate, fix: findings.slice(0, 3).map((item) => item.fix) } : gate;
}
