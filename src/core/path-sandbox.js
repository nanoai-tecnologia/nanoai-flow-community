import path from 'node:path';
import { promises as fs } from 'node:fs';

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function escapeError(candidate, reason = 'fora da raiz') {
  const error = new Error(`Path ${reason} do projeto: ${candidate}`);
  error.code = 'NANO_PATH_ESCAPE';
  return error;
}

export function resolveProjectPath(root, candidate = '.') {
  const projectRoot = path.resolve(root);
  const target = path.resolve(projectRoot, candidate);
  if (inside(projectRoot, target)) return target;
  throw escapeError(candidate);
}

async function nearestExisting(target) {
  let current = target;
  while (true) {
    try {
      await fs.lstat(current);
      return current;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      current = parent;
    }
  }
}

export async function resolveProjectPathSafe(root, candidate = '.') {
  const target = resolveProjectPath(root, candidate);
  const lexicalRoot = path.resolve(root);
  const realRoot = await fs.realpath(lexicalRoot).catch(() => lexicalRoot);
  const existing = await nearestExisting(target);
  const realExisting = await fs.realpath(existing);
  if (!inside(realRoot, realExisting)) throw escapeError(candidate, 'resolve por symlink para fora');
  return target;
}

export function relativeProjectPath(root, candidate = '.') {
  return path.relative(path.resolve(root), resolveProjectPath(root, candidate)) || '.';
}
