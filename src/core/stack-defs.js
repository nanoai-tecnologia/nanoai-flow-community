// Stack definitions — DATA ONLY. The engine (stacks.js) knows no name from here.
// Rules: file (exists), glob (root), fileContains {file, pattern}, anyOf, allOf,
// always. supersedes: ids this stack absorbs when both match (kills the false
// polyglot).
//
// Community offering (ADR 0004 §6, kept by ADR 0008 §2): basic packs — generic, JS/TS
// and Python. The advanced packs (frameworks, other languages,
// security/regulatory) are Enterprise overlay content and arrive in the same
// format through `.nano/stacks.json` (see customStacks in stacks.js). The engine
// is identical for both.
//
// hints: per-command tip, emitted as a catalog comment (suggestion, not default).
const PYTEST_HINTS = { test: 'pytest -n auto paraleliza (pytest-xdist); exige testes independentes de ordem e sem banco/porta compartilhados', coverage: 'pytest -n auto --cov --cov-fail-under=80 (pytest-xdist + pytest-cov são compatíveis)' };
export const STACK_DEFS = [
  { id: 'node', routes: [{ glob: 'src/**/*.js', pattern: "\\b(?:app|router)\\.(?:get|post|put|patch|delete)\\(\\s*['\"]([^'\"]+)" }, { glob: 'src/**/*.ts', pattern: "\\b(?:app|router)\\.(?:get|post|put|patch|delete)\\(\\s*['\"]([^'\"]+)" }], priority: 20, detect: { file: 'package.json' }, entryPoints: ['package.json'], gates: { test: 'npm test' } },
  { id: 'python', priority: 20, detect: { anyOf: [{ file: 'pyproject.toml' }, { file: 'requirements.txt' }] }, entryPoints: ['pyproject.toml', 'requirements.txt'], gates: { test: 'pytest', coverage: 'pytest --cov --cov-fail-under=80' }, hints: PYTEST_HINTS },
  { id: 'generic', priority: -1, detect: { always: true }, entryPoints: [], gates: {} }
];
