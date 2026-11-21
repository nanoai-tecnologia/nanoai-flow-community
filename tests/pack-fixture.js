import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

// Synthetic packs to exercise the stack ENGINE without depending on any advanced
// pack: those are Enterprise overlay content (ADR 0004 §6, ADR 0008 §4) and do not live in
// the open core. The format is the same one the overlay delivers in
// `.nano/stacks.json`.
export const ACME_PACK = [
  {
    id: 'acme-web',
    priority: 40,
    supersedes: ['acme-runtime', 'node'],
    detect: { anyOf: [{ file: 'acme.config' }, { fileContains: { file: 'deps.json', pattern: 'acme/web' } }] },
    entryPoints: ['acme.config'],
    gates: { test: 'acme test', lint: 'acme lint' },
    routes: [{ glob: 'routes/*.acme', pattern: "Route::(?:get|post)\\s*\\(\\s*['\"]([^'\"]+)" }]
  },
  {
    id: 'acme-api',
    priority: 40,
    supersedes: ['acme-runtime'],
    detect: { fileContains: { file: 'deps.json', pattern: 'acme/api' } },
    entryPoints: ['api.acme'],
    gates: { test: 'acme test --api' }
  },
  { id: 'acme-runtime', priority: 18, detect: { file: 'deps.json' }, entryPoints: ['deps.json'], gates: { test: 'acme run test' } }
];

// Installs the pack into the project through the same extension point the
// overlay uses.
export async function installPack(root, pack = ACME_PACK) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'stacks.json'), JSON.stringify(pack));
  return root;
}
