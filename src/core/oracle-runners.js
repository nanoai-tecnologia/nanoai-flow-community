import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { NPM_RUNNERS, PY_RUNNER_MODULES } from './test-runners.js';

// The installed test runner is an oracle too: patching jest-circus inside
// node_modules or _pytest inside a venv turns every red test green without
// touching a tracked file, and swapping the runner version changes how the
// existing tests run. Each package present — the known runners plus the
// packages the test setup names (preset, testEnvironment, `--require tsx`) —
// is fingerprinted by content (path and bytes of every file, nested
// node_modules and symlinks apart), so reinstalling the same version keeps the
// hash and `npm ci` does not fail the gate. In a virtualenv (any directory
// with pyvenv.cfg, also under .tox/.nox) the runner modules count, and so does
// what Python runs on its own at start: *.pth, sitecustomize/usercustomize and
// pytest plugins registered by entry point ([pytest11]).
// Known limit: other dependencies a runner loads (its transitive closure) are
// trusted; CI on a clean install is the backstop there.

const FULL_READ_MAX = 4 * 1024 * 1024;
const MAX_DEPTH = 12;
const BATCH = 64;
const BOOT = /^(?:.+\.pth|sitecustomize\.py|usercustomize\.py)$/;

async function filesUnder(dir, rel = '', out = [], depth = 0) {
  if (depth > MAX_DEPTH) return out;
  const entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) out.push(`${child} -> link`);
    else if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '__pycache__') await filesUnder(dir, child, out, depth + 1);
    else if (entry.isFile()) out.push(child);
  }
  return out;
}

// One file's contribution; a file removed or locked mid-read (npm ci, an
// antivirus) counts as unreadable instead of crashing start/check/accept.
async function fileDigest(dir, rel) {
  if (rel.endsWith(' -> link')) return rel;
  try {
    const { size } = await fs.stat(path.join(dir, rel));
    const bytes = size <= FULL_READ_MAX ? await fs.readFile(path.join(dir, rel)) : '';
    return `${rel}\0${size}\0${createHash('sha256').update(bytes).digest('hex')}`;
  } catch {
    return `${rel}\0unreadable`;
  }
}

async function fingerprint(dir, files) {
  if (!files.length) return null;
  const hash = createHash('sha256');
  for (let start = 0; start < files.length; start += BATCH) {
    for (const part of await Promise.all(files.slice(start, start + BATCH).map((rel) => fileDigest(dir, rel)))) hash.update(`${part}\n`);
  }
  return `runner:${hash.digest('hex')}`;
}

const isVenv = (root, rel) => fs.stat(path.join(root, rel, 'pyvenv.cfg')).then(() => true, () => false);

// Virtualenvs: root children and .tox/.nox environments holding pyvenv.cfg.
async function venvs(root) {
  const children = async (rel) => (await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory()).map((entry) => (rel ? `${rel}/${entry.name}` : entry.name));
  const candidates = [...await children(''), ...await children('.tox'), ...await children('.nox')];
  const out = [];
  for (const rel of candidates) if (await isVenv(root, rel)) out.push(rel);
  return out;
}

async function sitePackages(root) {
  const out = [];
  for (const venv of await venvs(root)) {
    out.push(`${venv}/Lib/site-packages`);
    const lib = await fs.readdir(path.join(root, venv, 'lib')).catch(() => []);
    out.push(...lib.filter((name) => name.startsWith('python')).map((name) => `${venv}/lib/${name}/site-packages`));
  }
  return out;
}

// What a site-packages runs without being imported by name.
async function bootFiles(root, site) {
  const entries = await fs.readdir(path.join(root, site), { withFileTypes: true }).catch(() => []);
  const files = entries.filter((entry) => entry.isFile() && BOOT.test(entry.name)).map((entry) => entry.name);
  for (const entry of entries.filter((item) => item.isDirectory() && /\.(?:dist|egg)-info$/.test(item.name))) {
    const points = await fs.readFile(path.join(root, site, entry.name, 'entry_points.txt'), 'utf8').catch(() => '');
    if (/^\s*\[pytest11\]/m.test(points)) files.push(`${entry.name}/entry_points.txt`);
  }
  return files.sort();
}

// node_modules of the root and of each directory holding a manifest (workspaces).
function npmCandidates(packages, walked) {
  const dirs = new Set(['', ...walked.filter((rel) => path.posix.basename(rel) === 'package.json').map((rel) => path.posix.dirname(rel)).filter((dir) => dir !== '.')]);
  const names = [...new Set([...NPM_RUNNERS, ...packages])];
  return [...dirs].flatMap((dir) => names.map((name) => (dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`)));
}

/** { 'node_modules/jest': 'runner:…', '.venv/lib/python3.12/site-packages/_pytest': … } for runners present. */
export async function runnerEntries(root, packages = [], walked = []) {
  const out = {};
  const add = async (rel, dir, files) => {
    const value = await fingerprint(path.join(root, dir), files);
    if (value) out[rel] = value;
  };
  for (const rel of npmCandidates(packages, walked)) await add(rel, rel, await filesUnder(path.join(root, rel)));
  for (const site of await sitePackages(root)) {
    for (const name of PY_RUNNER_MODULES) await add(`${site}/${name}`, `${site}/${name}`, await filesUnder(path.join(root, site, name)));
    await add(`${site}/(boot)`, site, await bootFiles(root, site));
  }
  return out;
}
