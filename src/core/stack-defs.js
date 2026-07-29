// Definições de stack — SÓ DADOS. O motor (stacks.js) não conhece nenhum nome daqui.
// Regras: file (exists), glob (raiz), fileContains {file, pattern}, anyOf, allOf, always.
// supersedes: ids que esta stack absorve quando ambas casam (mata falso-poliglota).
//
// Oferta Community (ADR 0004 §6 / ADR 0005 §8): packs básicos — generic, JS/TS e
// Python. Os packs avançados (frameworks, demais linguagens, segurança/regulatório)
// são conteúdo do overlay Professional e entram pelo mesmo formato via
// `.nano/stacks.json` (ver customStacks em stacks.js). O motor é idêntico nos dois.
export const STACK_DEFS = [
  { id: 'node', routes: [{ glob: 'src/**/*.js', pattern: "\\b(?:app|router)\\.(?:get|post|put|patch|delete)\\(\\s*['\"]([^'\"]+)" }, { glob: 'src/**/*.ts', pattern: "\\b(?:app|router)\\.(?:get|post|put|patch|delete)\\(\\s*['\"]([^'\"]+)" }], priority: 20, detect: { file: 'package.json' }, entryPoints: ['package.json'], gates: { test: 'npm test' } },
  { id: 'python', priority: 20, detect: { anyOf: [{ file: 'pyproject.toml' }, { file: 'requirements.txt' }] }, entryPoints: ['pyproject.toml', 'requirements.txt'], gates: { test: 'pytest' } },
  { id: 'generic', priority: -1, detect: { always: true }, entryPoints: [], gates: {} }
];
