import path from 'node:path';
import { promises as fs } from 'node:fs';
import { gitRun } from './git.js';
import { SLICE, REF, RUNNER, sliceHash } from './oracle-files.js';
import { isManifest } from './test-manifest.js';

// Snapshots taken by an older engine did not hash every kind of oracle the
// current one does (oracle-files.js): version 1 had whole files only, version
// 2 (#69) added manifest slices, version 3 added referenced files and runner
// packages. Comparing such a snapshot with today's full set would flag every
// new kind as added; skipping them would leave the issue blind. Instead the
// missing kinds are rebuilt from git at the snapshot time: an entry whose
// content then matches today's counts as unchanged, a manifest slice that
// existed then and is gone counts as removed, and whatever git cannot tell
// (untracked files, installed runners) stays added — the gate fails until a
// human releases it with an override.

export const SNAPSHOT_VERSION = 3;

export const storedVersion = (entry) => entry?.version ?? (entry?.manifests ? 2 : 1);

export function knownKind(hash, version) {
  if (hash.startsWith(SLICE)) return version >= 2;
  if (hash.startsWith(REF) || hash.startsWith(RUNNER)) return version >= 3;
  return true;
}

async function commitAt(root, createdAt) {
  const result = await gitRun(root, ['rev-list', '-1', `--before=${createdAt}`, 'HEAD']);
  return result.ok && result.stdout.trim() ? result.stdout.trim() : null;
}

async function blobText(root, sha, rel) {
  const result = await gitRun(root, ['show', `${sha}:${rel}`]);
  return result.ok ? result.stdout : null;
}

const lf = (text) => text.replace(/\r\n/g, '\n');

// Start-time hash of one entry of a kind the snapshot never saw; null when git cannot tell.
async function startHash(root, sha, rel, hash) {
  if (hash.startsWith(RUNNER)) return null;
  const then = await blobText(root, sha, rel);
  if (then === null) return null;
  if (hash.startsWith(SLICE)) return sliceHash(rel, then);
  const now = await fs.readFile(path.join(root, rel), 'utf8').catch(() => null);
  return now !== null && lf(now) === lf(then) ? hash : `${REF}changed-since-start`;
}

// Manifests with a test slice at the snapshot time that no longer have one.
async function vanishedSlices(root, sha, current) {
  const listed = await gitRun(root, ['ls-tree', '-r', '--name-only', sha]);
  const out = {};
  for (const rel of listed.ok ? listed.stdout.split('\n').filter((line) => line && isManifest(line) && !(line in current)) : []) {
    const hash = sliceHash(rel, (await blobText(root, sha, rel)) ?? '');
    if (hash) out[rel] = hash;
  }
  return out;
}

/** Start-time entries, rebuilt from git, for the kinds an older snapshot lacks. */
export async function legacyBaseline(root, entry, current) {
  const version = storedVersion(entry);
  const sha = await commitAt(root, entry.createdAt);
  if (!sha) return {};
  const out = version < 2 ? await vanishedSlices(root, sha, current) : {};
  for (const [rel, hash] of Object.entries(current)) {
    if (knownKind(hash, version) || rel in entry.files) continue;
    const then = await startHash(root, sha, rel, hash);
    if (then) out[rel] = then;
  }
  return out;
}
