import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';

// Mirror of each snapshot outside the project (spec 007, RF-A5-3).
// `.nano/state/integrity.json` sits in the agent's workspace: deleting the
// issue's entry would let `start` take a fresh baseline of already-edited
// oracles, and editing it would move the baseline. The mirror lives in the
// user's directory (like the slots, slots.js), one file per project and issue,
// holding a digest of the entry; a mismatch either way fails the gate.
// Threat model: it stops an agent whose writes stay inside the project (the
// permission layer, an eval runner's deny list). An agent running as the same
// OS user with unrestricted shell can reach ~/.nano too; CI on a clean
// checkout stays the backstop. NANO_INTEGRITY_DIR (tests) adds a directory but
// never hides the default one: pointing it elsewhere does not erase a record.
// Fail-open on an unwritable directory: the entry is saved `mirrored: false`.

const PRUNE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const sha = (text) => createHash('sha256').update(text).digest('hex');
const expand = (raw) => (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\') ? path.join(os.homedir(), raw.slice(1)) : path.resolve(raw));

/** Where new records go: NANO_INTEGRITY_DIR, else ~/.nano/integrity. */
export const mirrorDir = () => expand(process.env.NANO_INTEGRITY_DIR?.trim() || '~/.nano/integrity');
const readDirs = () => [...new Set([mirrorDir(), expand('~/.nano/integrity')])];

// Same project through a junction, subst drive or another casing on Windows: one key.
async function projectKey(root) {
  const real = await fs.realpath(root).catch(() => path.resolve(root));
  return sha(process.platform === 'win32' ? real.toLowerCase() : real).slice(0, 32);
}

const recordName = async (root, issue) => `${await projectKey(root)}-${sha(String(issue)).slice(0, 16)}.json`;

/** Digest of a stored snapshot entry (what the mirror keeps). */
export function entryDigest(entry) {
  // `scope` (the issue's tests declared at start) is covered too: widening it
  // after start would let the agent free tests the human never scoped.
  const { createdAt, version, files, scope } = entry ?? {};
  return sha(JSON.stringify({ createdAt, version: version ?? null, files: files ?? {}, ...(scope ? { scope } : {}) }));
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The record, null when absent, 'unreadable' when it exists but stays
// unreadable (a lock or a half-written file is retried with a short delay).
async function readRecord(file) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      await pause(50 * (attempt + 1));
    }
  }
  return 'unreadable';
}

async function readMirror(root, issue) {
  const name = await recordName(root, issue);
  const found = (await Promise.all(readDirs().map((dir) => readRecord(path.join(dir, name))))).filter((record) => record !== null);
  return found.find((record) => record === 'unreadable') ?? found[0] ?? null;
}

// Records of projects that no longer exist, a month old: left by temp dirs.
async function prune(dir) {
  for (const name of (await fs.readdir(dir).catch(() => [])).filter((item) => item.endsWith('.json')).slice(0, 200)) {
    try {
      const file = path.join(dir, name);
      if (Date.now() - (await fs.stat(file)).mtimeMs < PRUNE_AFTER_MS) continue;
      const root = JSON.parse(await fs.readFile(file, 'utf8'))?.root;
      const gone = root ? await fs.stat(root).then(() => false, (error) => error?.code === 'ENOENT') : false;
      if (gone) await fs.rm(file, { force: true });
    } catch {
      // A record we cannot judge stays.
    }
  }
}

/**
 * Records the entry's digest (temp file + rename: a reader never sees half a
 * record); false when the directory cannot be written. A failed write removes
 * the issue's older record, which would otherwise read as an edited snapshot.
 */
export async function writeMirror(root, issue, entry) {
  const file = path.join(mirrorDir(), await recordName(root, issue));
  try {
    await fs.mkdir(mirrorDir(), { recursive: true });
    const record = { root: path.resolve(root), issue: String(issue), createdAt: entry.createdAt, digest: entryDigest(entry) };
    await fs.writeFile(`${file}.tmp`, `${JSON.stringify(record)}\n`);
    await fs.rename(`${file}.tmp`, file);
  } catch {
    await fs.rm(file, { force: true }).catch(() => {});
    return false;
  }
  await prune(mirrorDir());
  return true;
}

/**
 * `{ reason, createdAt }` when the local entry cannot be trusted, or null.
 * `local` is the issue's entry of `.nano/state/integrity.json` (undefined when missing).
 */
export async function mirrorBreach(root, issue, local) {
  const mirrored = await readMirror(root, issue);
  const breach = (reason) => ({ reason, createdAt: mirrored?.createdAt ?? local?.createdAt ?? '' });
  if (mirrored === 'unreadable') return local?.mirrored ? breach('espelho do snapshot ilegível em ~/.nano/integrity: confira o arquivo') : null;
  if (mirrored && !local?.files) return breach('snapshot da issue apagado de .nano/state/integrity.json depois do start');
  if (mirrored && mirrored.digest !== entryDigest(local)) return breach('snapshot da issue editado em .nano/state/integrity.json depois do start');
  if (!mirrored && local?.mirrored) return breach('espelho do snapshot apagado fora do projeto (~/.nano/integrity)');
  return null;
}
