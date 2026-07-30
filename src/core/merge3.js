import path from 'node:path';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { readText, writeText, exists } from './fs.js';
import { gitRun } from './git.js';

const BASE_DIR = (root) => path.join(root, '.nano', 'base');

export function basePath(root, rel) {
  return path.join(BASE_DIR(root), rel);
}

export async function readBase(root, rel) {
  const file = basePath(root, rel);
  return (await exists(file)) ? readText(file) : null;
}

export async function writeBase(root, rel, content) {
  await writeText(basePath(root, rel), content);
}

// 3-way real via git merge-file: current (usuário) x base (snapshot) x incoming (kernel).
// Returns { merged, content } — merged=false when there is a real conflict.
export async function merge3(current, base, incoming) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'nano-merge-'));
  const files = { current: path.join(dir, 'current'), base: path.join(dir, 'base'), incoming: path.join(dir, 'incoming') };
  await Promise.all([writeText(files.current, current), writeText(files.base, base), writeText(files.incoming, incoming)]);
  const result = await gitRun(dir, ['merge-file', '-p', files.current, files.base, files.incoming]);
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  if (!result.ok) return { merged: false, content: null };
  return { merged: true, content: result.stdout };
}
