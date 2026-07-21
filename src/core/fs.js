import { promises as fs } from 'node:fs';
import path from 'node:path';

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

export async function listFiles(root, options = {}) {
  const ignored = options.ignored ?? new Set(['.git', 'node_modules', 'dist', 'vendor']);
  const output = [];
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (ignored.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      if (entry.isFile()) output.push(full);
    }
  }
  await walk(root);
  return output;
}
