import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';

// Mirror of each snapshot outside the project (spec 007, RF-A5-3).
// `.nano/state/integrity.json` sits in the agent's workspace: deleting the
// issue's entry would let `start` take a fresh baseline of already-edited
// oracles, and editing it would move the baseline. The mirror lives in the
// user's directory (like the slots, slots.js), keyed by the project path, and
// holds a digest of every entry; a mismatch either way fails the gate. An agent
// confined to the project cannot reach it. Fail-open on an unwritable
// directory: the snapshot then works as before, marked unmirrored.

const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export function mirrorDir() {
  const raw = process.env.NANO_INTEGRITY_DIR?.trim() || '~/.nano/integrity';
  return raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\') ? path.join(os.homedir(), raw.slice(1)) : path.resolve(raw);
}

const keyOf = (root) => createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 32);
const mirrorFile = (root) => path.join(mirrorDir(), `${keyOf(root)}.json`);

/** Digest of a stored snapshot entry (what the mirror keeps). */
export function entryDigest(entry) {
  const { createdAt, version, files } = entry ?? {};
  return createHash('sha256').update(JSON.stringify({ createdAt, version: version ?? null, files: files ?? {} })).digest('hex');
}

export async function readMirror(root) {
  try {
    return JSON.parse(await fs.readFile(mirrorFile(root), 'utf8'))?.issues ?? {};
  } catch {
    return {};
  }
}

// Mirrors of projects that no longer exist, a month old: left by temp dirs.
async function prune(dir) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json')).slice(0, 200);
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat || Date.now() - stat.mtimeMs < PRUNE_AFTER_MS) continue;
    const root = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{}'))?.root;
    if (root && !(await fs.stat(root).catch(() => null))) await fs.rm(file, { force: true });
  }
}

/** Records the entry's digest; false when the directory cannot be written. */
export async function writeMirror(root, issue, entry) {
  try {
    const issues = await readMirror(root);
    issues[issue] = { createdAt: entry.createdAt, digest: entryDigest(entry) };
    await fs.mkdir(mirrorDir(), { recursive: true });
    await fs.writeFile(mirrorFile(root), `${JSON.stringify({ root: path.resolve(root), issues })}\n`);
    await prune(mirrorDir());
    return true;
  } catch {
    return false;
  }
}

/**
 * `{ reason, createdAt }` when the local entry cannot be trusted, or null.
 * `local` is the issue's entry of `.nano/state/integrity.json` (undefined when missing).
 */
export async function mirrorBreach(root, issue, local) {
  const mirrored = (await readMirror(root))[issue];
  const breach = (reason) => ({ reason, createdAt: mirrored?.createdAt ?? local?.createdAt ?? '' });
  if (mirrored && !local?.files) return breach('snapshot da issue apagado de .nano/state/integrity.json depois do start');
  if (mirrored && mirrored.digest !== entryDigest(local)) return breach('snapshot da issue editado em .nano/state/integrity.json depois do start');
  if (!mirrored && local?.mirrored) return breach('espelho do snapshot apagado fora do projeto (~/.nano/integrity)');
  return null;
}
