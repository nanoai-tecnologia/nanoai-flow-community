import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { readText } from './fs.js';
import { isTestFile } from './tamper.js';
import { parseYaml } from './yaml.js';
import { hiddenDir, isHiddenPath } from './hidden-dir.js';
import { isManifest, testConfigSlice } from './test-manifest.js';
import { referencedFiles } from './oracle-refs.js';
import { runnerEntries } from './oracle-runners.js';

// What the oracle snapshot hashes (spec 007, RF-A5-1). Each entry's hash says
// its kind:
//   bare hex  — tests, test/coverage configs, catalog test scripts, contract,
//               hidden checks (found by walking the tree);
//   `slice:`  — the test-config slice of a manifest (test-manifest.js);
//   `ref:`    — files the test config points to and configs a runner reads
//               only when it is in use (oracle-refs.js), wherever they live;
//   `runner:` — the installed test runner packages (oracle-runners.js).

export const SLICE = 'slice:';
export const REF = 'ref:';
export const RUNNER = 'runner:';
// Build output, dependencies and engine bookkeeping: regenerated, never walked.
const SKIP_DIRS = new Set(['.git', 'node_modules', '.worktrees', 'dist', 'build', 'out', 'coverage', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.turbo', '.cache', '.tox', '.pytest_cache', '.mypy_cache', '.gradle']);
const SKIP_PATHS = new Set(['.nano/cache', '.nano/state', '.nano/receipts']);
const CONFIG = /^(?:(?:jest|vitest|karma|playwright|cypress|ava|wdio)\.config\.[cm]?[jt]s(?:on)?|vitest\.workspace\.[cm]?[jt]s(?:on)?|(?:karma|wdio)\.conf\.[cm]?[jt]s|jest\.setup\.[cm]?[jt]s|\.(?:mocharc|nycrc|c8rc|taprc)(?:\.(?:json|ya?ml|[cm]?js))?|pytest\.ini|\.?pytest\.toml|jasmine\.json|tox\.ini|\.coveragerc|conftest\.py|\.?codecov\.ya?ml|phpunit\.xml(?:\.dist)?)$/;
const CONTRACT = /^\.nano\/(?:policies\/.+|permissions\.yml|commands\.yml)$/;
// Not `check`: it usually composes lint and build too, whose scripts are code.
const TEST_COMMANDS = ['test', 'coverage'];
const READ_BATCH = 128;

export const isConfig = (rel) => CONFIG.test(path.posix.basename(rel));
export const sha = (data) => createHash('sha256').update(data).digest('hex');

/** Text of the catalog's test commands (`test`, `coverage` and what they compose). */
export function testCommandText(catalog) {
  const commands = parseYaml(catalog ?? '')?.commands ?? {};
  const names = new Set(TEST_COMMANDS.flatMap((name) => [name, ...(commands[name]?.composed_of ?? [])]));
  return [...names].flatMap((name) => [commands[name]?.command, commands[name]?.affected_command]).filter(Boolean).join(' ');
}

// Files the catalog's test commands run (`node tools/test-suite.mjs`): as much
// an oracle as the tests themselves.
export function commandScripts(catalog) {
  const words = testCommandText(catalog).split(/\s+/);
  return new Set(words.map((word) => word.replace(/^['"]|['"]$/g, '').replace(/^\.\//, '')).filter((word) => /^[\w./-]+\.\w+$/.test(word)));
}

// The hidden acceptance directory (spec 007, RF-B3-3) is an oracle file by file.
async function oracleMatcher(root, scripts) {
  const hidden = await hiddenDir(root);
  return (rel) => CONTRACT.test(rel) || isTestFile(rel) || isConfig(rel) || scripts.has(rel) || isHiddenPath(rel, hidden);
}

/** Test files the gate treats as plain tests: new ones never fail it (TDD). */
export async function plainTestMatcher(root) {
  const hidden = await hiddenDir(root);
  return (rel) => isTestFile(rel) && !isConfig(rel) && !isHiddenPath(rel, hidden);
}

async function walk(root, rel, isOracle, out, venvs) {
  const entries = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
  // A virtualenv of any name and depth (pyvenv.cfg) is fingerprinted as
  // runner (oracle-runners.js), not walked; a repository or worktree nested
  // inside this one has its own oracles.
  if (rel && entries.some((entry) => entry.name === 'pyvenv.cfg')) return venvs.push(rel);
  if (rel && entries.some((entry) => entry.name === '.git')) return null;
  const skippedVenv = (child) => fs.stat(path.join(root, child, 'pyvenv.cfg')).then(() => venvs.push(child), () => null);
  return Promise.all(entries.map((entry) => {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) return skippedVenv(child);
    if (entry.isDirectory()) return SKIP_PATHS.has(child) ? null : walk(root, child, isOracle, out, venvs);
    if (entry.isFile() && isOracle(child)) out.push(child);
    return null;
  }));
}

export async function hashWhole(root, rel) {
  try {
    return sha(await fs.readFile(path.join(root, rel)));
  } catch {
    return 'unreadable';
  }
}

/** Hash of a manifest's test slice as stored, or null when it holds no test config. */
export function sliceHash(rel, text) {
  const slice = testConfigSlice(rel, text);
  return slice === null ? null : `${SLICE}${sha(slice)}`;
}

async function hashAll(rels, hash) {
  const out = [];
  for (let start = 0; start < rels.length; start += READ_BATCH) out.push(...await Promise.all(rels.slice(start, start + READ_BATCH).map(hash)));
  return Object.fromEntries(rels.map((rel, index) => [rel, out[index]]).filter(([, value]) => value !== null));
}

// Walked entries: whole oracle files and manifest slices, plus the venvs met.
async function walked(root, whole) {
  const files = [];
  const venvs = [];
  await walk(root, '', (rel) => whole(rel) || isManifest(rel), files, venvs);
  const text = (rel) => fs.readFile(path.join(root, rel), 'utf8').catch(() => null);
  return { venvs, base: await hashAll(files, async (rel) => (whole(rel) ? hashWhole(root, rel) : sliceHash(rel, (await text(rel)) ?? ''))) };
}

/** `{ files: { rel: hash } sorted by path, refs: Set }` — refs: what the test setup points to. */
export async function collectOracles(root) {
  const catalog = await readText(path.join(root, '.nano', 'commands.yml'), '');
  const { base, venvs } = await walked(root, await oracleMatcher(root, commandScripts(catalog)));
  const { files: refs, packages } = await referencedFiles(root, Object.keys(base), testCommandText(catalog));
  const refHashes = await hashAll(refs.filter((rel) => !(rel in base)), async (rel) => `${REF}${await hashWhole(root, rel)}`);
  const all = { ...base, ...refHashes, ...(await runnerEntries(root, packages, Object.keys(base), venvs)) };
  return { files: Object.fromEntries(Object.keys(all).sort().map((rel) => [rel, all[rel]])), refs: new Set(refs) };
}

/** { rel: hash } of every oracle under root, sorted by path. */
export async function snapshotOracles(root) {
  return (await collectOracles(root)).files;
}
