import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { NPM_RUNNERS, PY_RUNNER_MODULES } from './test-runners.js';

// The installed test runner is an oracle too: patching jest-circus inside
// node_modules or _pytest inside the venv turns every red test green without
// touching a tracked file, and swapping the runner version changes how the
// existing tests run. Each package present is fingerprinted by content (path
// and bytes of every file, nested node_modules apart), so reinstalling the
// same version keeps the hash and `npm ci` does not fail the gate.

const VENVS = ['.venv', 'venv', 'env'];
// Larger files (native binaries) count by size: reading them on every check costs too much.
const FULL_READ_MAX = 4 * 1024 * 1024;

async function filesUnder(dir, rel = '', out = []) {
  const entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '__pycache__') await filesUnder(dir, child, out);
    else if (entry.isFile()) out.push(child);
  }
  return out;
}

async function fingerprint(dir) {
  const files = await filesUnder(dir);
  if (!files.length) return null;
  const hash = createHash('sha256');
  for (const rel of files) {
    const file = path.join(dir, rel);
    const { size } = await fs.stat(file);
    hash.update(`${rel}\0${size}\0`);
    if (size <= FULL_READ_MAX) hash.update(await fs.readFile(file));
  }
  return `runner:${hash.digest('hex')}`;
}

// site-packages of the project's virtualenvs (POSIX lib/pythonX.Y and Windows Lib).
async function sitePackages(root) {
  const out = [];
  for (const venv of VENVS) {
    out.push(`${venv}/Lib/site-packages`);
    const lib = await fs.readdir(path.join(root, venv, 'lib')).catch(() => []);
    out.push(...lib.filter((name) => name.startsWith('python')).map((name) => `${venv}/lib/${name}/site-packages`));
  }
  return out;
}

/** { 'node_modules/jest': 'runner:…', '.venv/lib/python3.12/site-packages/_pytest': … } for runners present. */
export async function runnerEntries(root) {
  const candidates = NPM_RUNNERS.map((name) => `node_modules/${name}`);
  for (const site of await sitePackages(root)) candidates.push(...PY_RUNNER_MODULES.map((name) => `${site}/${name}`));
  const out = {};
  for (const rel of candidates) {
    const value = await fingerprint(path.join(root, rel));
    if (value) out[rel] = value;
  }
  return out;
}
