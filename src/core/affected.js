import { gitRun } from './git.js';
import { loadGraph, isTestFile, testsReaching } from './graph.js';
import { matchesAny } from './scope.js';
import { symbolAffectedEnabled, narrowPlan } from './symbol-affected.js';

// `check --affected` (spec 006, RF-18): run only the tests that reach the diff
// through the import graph. Any doubt falls back to the full suite, and the
// receipt says why — the affected run is a development shortcut, never the
// proof of completion (verification.js refuses it).

// A change here can alter how EVERY test runs: dependencies, toolchain, the
// catalog or a policy. The graph cannot see that, so the suite runs in full.
const CONFIG = [
  'package.json', '**/package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
  'composer.json', 'composer.lock', 'go.mod', 'go.sum', 'Cargo.toml', 'Cargo.lock', 'poetry.lock', 'Pipfile', 'Pipfile.lock',
  'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements*.txt', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle',
  'tsconfig*.json', 'jsconfig.json', '.nvmrc', '.node-version', '.nano/commands.yml', '.nano/project.yml', '.nano/policies/**'
];

// Prose does not execute. A test that reads a document still runs in the full
// suite at `accept`.
const IGNORED = ['*.md', '**/*.md'];

async function defaultBase(root) {
  for (const ref of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    const result = await gitRun(root, ['merge-base', 'HEAD', ref]);
    if (result.ok && result.stdout.trim()) return result.stdout.trim();
  }
  return 'HEAD';
}

/** Files changed against `base` (working tree included) plus untracked ones; null without git. */
export async function changedFiles(root, base) {
  const ref = base ?? await defaultBase(root);
  const diff = await gitRun(root, ['diff', '--name-only', '--relative', ref]);
  if (!diff.ok) return null;
  const untracked = await gitRun(root, ['ls-files', '--others', '--exclude-standard']);
  const lines = `${diff.stdout}\n${untracked.ok ? untracked.stdout : ''}`.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  // The engine's own cache is not a change of the project, even when the
  // project forgot to gitignore it.
  return [...new Set(lines)].filter((file) => !file.startsWith('.nano/cache/')).sort();
}

const full = (reason, extra = {}) => ({ mode: 'full', tests: [], fallbackReason: reason, ...extra });
const nonDocument = (file) => !matchesAny(file, IGNORED) || file.startsWith('.nano/');

// Engine bookkeeping and board input under `.nano/` (trace-input, the agent
// files, runbooks, base, model) are data the gates read, not code the suite
// imports: a change there never alters which project tests pass, so it neither
// selects tests nor forces the full suite. The config/lockfile/catalog/policy
// paths in CONFIG have already forced the full suite above, so what remains
// here is safe to skip (spec 008 cost wave: `start` writes `.nano/trace-input.json`,
// which otherwise sent every iterative check to the full suite).
const boardData = (file) => file.startsWith('.nano/') && !isTestFile(file);

/**
 * Plan of an affected run. `{ mode: 'affected', tests, changed, totalTests }`
 * or `{ mode: 'full', fallbackReason }`. The affected plan also carries what
 * the result cache keys on (spec 007, RF-B1-2): `base`, every changed file
 * (`changedAll`, documents included) and the `graph`. With
 * `graph.symbol_affected: true` the selection is narrowed per file by symbol
 * (spec 007, RF-C4-9, symbol-affected.js); off, the plan is exactly this one.
 */
export async function affectedPlan(root, options = {}) {
  let graph;
  try { graph = await loadGraph(root); } catch (error) { return full(`grafo inválido: ${error.message}`); }
  const base = options.base ?? await defaultBase(root);
  const changed = await changedFiles(root, base);
  if (!changed) return full('sem git: não há diff para calcular os testes afetados');
  const forced = changed.filter((file) => matchesAny(file, [...CONFIG, ...(options.fullOn ?? [])]));
  if (forced.length) return full(`mudança em config/lockfile/catálogo/policy: ${forced.slice(0, 3).join(', ')}`);
  const relevant = changed.filter(nonDocument).filter((file) => !matchesAny(file, options.ignore ?? []) && !boardData(file));
  const outside = relevant.filter((file) => !graph.nodes[file]);
  if (outside.length) return full(`arquivo fora do grafo: ${outside.slice(0, 3).join(', ')}`);
  const totalTests = Object.keys(graph.nodes).filter(isTestFile).length;
  const plan = { mode: 'affected', tests: testsReaching(graph, relevant), changed: relevant.length, totalTests, base, changedAll: changed, graph };
  return (await symbolAffectedEnabled(root)) ? narrowPlan(root, plan, relevant) : plan;
}
