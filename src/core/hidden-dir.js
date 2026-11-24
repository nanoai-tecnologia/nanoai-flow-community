import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readQuality } from './policy.js';

// Where the hidden acceptance checks live (spec 007, RF-B3-1, RF-B3-3). Kept
// apart from hidden-checks.js (which runs them) so the integrity snapshot and
// the file sandbox can ask "is this path hidden?" without loading the runner.

export const HIDDEN_DIR = '.nano/hidden';

const posix = (value) => String(value ?? '').split('\\').join('/').replace(/^\.\//, '').replace(/\/+$/, '');
const fold = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);

export function hiddenDirOf(quality) {
  const configured = quality?.rules?.hidden_checks?.dir;
  return posix(typeof configured === 'string' && configured.trim() ? configured.trim() : HIDDEN_DIR);
}

export async function hiddenDir(root) {
  return hiddenDirOf(await readQuality(root).catch(() => null));
}

/** True when the project-relative path is the hidden directory or inside it. */
export function isHiddenPath(rel, dir = HIDDEN_DIR) {
  const target = fold(posix(rel));
  const base = fold(posix(dir));
  return target === base || target.startsWith(`${base}/`);
}

/** The nano_files sandbox refuses the hidden directory (read, write, list). */
export async function assertNotHidden(root, target) {
  const dir = await hiddenDir(root);
  const lexical = path.relative(path.resolve(root), path.resolve(target));
  const realRoot = await fs.realpath(root).catch(() => path.resolve(root));
  const real = await fs.realpath(target).then((resolved) => path.relative(realRoot, resolved)).catch(() => lexical);
  if ([lexical, real].some((rel) => isHiddenPath(rel, dir))) {
    const error = new Error(`Path protegido (critérios ocultos): ${posix(lexical)}. O conteúdo do diretório oculto não é lido pelo agente.`);
    error.code = 'NANO_PATH_HIDDEN';
    throw error;
  }
}
