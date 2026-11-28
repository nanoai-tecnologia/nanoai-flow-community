import { promises as fs } from 'node:fs';
import path from 'node:path';
import { visibleFiles } from './git.js';

// A floor, not the whole policy. These stay out even when the project forgets
// to ignore them, because walking a dependency tree is expensive enough to be
// worth refusing outright. Everything else the project declares is read from
// .gitignore, via git — see visibleFiles.
const DEFAULT_IGNORED = new Set(['.git', 'node_modules', 'dist', 'vendor']);

export async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

export async function readText(filePath, fallback = '') {
  if (!(await exists(filePath))) return fallback;
  return fs.readFile(filePath, 'utf8');
}

export async function readBytes(filePath) {
  return fs.readFile(filePath);
}

export async function writeText(filePath, content) {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, content, 'utf8');
}

export async function writeBytes(filePath, content) {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, content);
}

export async function copyIfMissing(filePath, content) {
  if (await exists(filePath)) return false;
  await writeText(filePath, content);
  return true;
}

// Every directory on the path to a visible file. Without this the walk still
// descends into an ignored subtree to produce nothing — and a compiled-view or
// build cache is exactly where the entry count explodes.
function directoriesWith(files) {
  const dirs = new Set();
  for (const file of files) {
    let dir = path.dirname(file);
    while (!dirs.has(dir)) {
      dirs.add(dir);
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return dirs;
}

// Files under `root` that are worth looking at. Ignored ones never appear, so
// callers do not each have to learn what a build artifact looks like.
//
// Pass `visible: null` to opt out and walk by name list alone — the escape hatch
// for reading a directory that is deliberately outside the project's git view.
export async function listFiles(root, options = {}) {
  const ignored = options.ignored ?? DEFAULT_IGNORED;
  const visible = 'visible' in options ? options.visible : await visibleFiles(root);
  const dirs = visible && directoriesWith(visible);
  const output = [];
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (ignored.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      const resolved = path.resolve(full);
      if (entry.isDirectory() && (!dirs || dirs.has(resolved))) await walk(full);
      if (entry.isFile() && (!visible || visible.has(resolved))) output.push(full);
    }
  }
  await walk(root);
  return output;
}

// Stats in batches, not one await per file: on a slow disk (CI runner) a serial
// loop made the graph refresh of 5,000 files take 3 s (spec 006 RNF-04: < 1 s).
const STAT_BATCH = 128;

/** fs.Stats (or null) of each root-relative path, in order. */
export async function statAll(root, rels) {
  const stats = [];
  for (let start = 0; start < rels.length; start += STAT_BATCH) {
    stats.push(...await Promise.all(rels.slice(start, start + STAT_BATCH).map((rel) => fs.stat(path.join(root, rel)).catch(() => null))));
  }
  return stats;
}
