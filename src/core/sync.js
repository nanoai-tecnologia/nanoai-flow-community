import path from 'node:path';
import { readText, writeText, exists } from './fs.js';
import { detectProject } from './detect.js';
import { buildManifest } from './manifest.js';
import { primaryStack } from './stacks.js';
import { readBase, writeBase, merge3 } from './merge3.js';

function syncInput(root, detected) {
  return {
    name: path.basename(root),
    type: 'custom',
    profile: 'strict',
    language: detected.languages[0] ?? 'custom',
    framework: detected.framework ?? 'custom',
    packageManager: detected.packageManager ?? 'pnpm',
    scm: 'local',
    ci: 'local'
  };
}

// Classificação 3-way por arquivo do manifesto:
// create (does not exist) · unchanged · update (only the kernel changed) ·
// merge (both changed, git merge-file resolved it) · conflict · custom (no base)
async function classify(root, entry) {
  const full = path.join(root, entry.file);
  if (!(await exists(full))) return { file: entry.file, action: 'create', content: entry.content };
  const current = await readText(full);
  if (current === entry.content) return { file: entry.file, action: 'unchanged', content: entry.content };
  const base = await readBase(root, entry.file);
  if (base === null) return { file: entry.file, action: 'custom', content: entry.content };
  if (base === current) return { file: entry.file, action: 'update', content: entry.content };
  if (base === entry.content) return { file: entry.file, action: 'custom', content: entry.content };
  const result = await merge3(current, base, entry.content);
  if (result.merged) return { file: entry.file, action: 'merge', content: result.content };
  return { file: entry.file, action: 'conflict', content: entry.content };
}

const WRITABLE = new Set(['create', 'update', 'merge']);

async function applyPlan(root, planned, options) {
  for (const item of planned) {
    const writable = WRITABLE.has(item.action) || (options.force && (item.action === 'custom' || item.action === 'conflict'));
    if (writable) await writeText(path.join(root, item.file), item.content);
  }
}

// The base only advances once the disk reflects the kernel (written or already
// equal). Unapplied conflicts and customs keep the old base — it is what makes
// a future 3-way merge possible.
async function refreshBases(root, planned, options) {
  for (const item of planned) {
    const written = WRITABLE.has(item.action) || item.action === 'unchanged'
      || (options.force && (item.action === 'custom' || item.action === 'conflict'));
    if (written) await writeBase(root, item.file, item.content);
  }
}

function group(planned, action) {
  return planned.filter((p) => p.action === action).map((p) => p.file);
}

export async function sync(root, options = {}) {
  const detected = await detectProject(root);
  const manifest = buildManifest(syncInput(root, detected), await primaryStack(root));
  const planned = await Promise.all(manifest.map((entry) => classify(root, entry)));
  if (options.apply) {
    await applyPlan(root, planned, options);
    await refreshBases(root, planned, options);
  }
  return summarize(planned, options);
}

function summarize(planned, options) {
  return {
    applied: Boolean(options.apply),
    force: Boolean(options.force),
    created: group(planned, 'create'),
    updated: group(planned, 'update'),
    merged: group(planned, 'merge'),
    conflicts: group(planned, 'conflict'),
    custom: group(planned, 'custom'),
    unchanged: planned.filter((p) => p.action === 'unchanged').length,
    hint: options.apply ? undefined : 'dry-run: --apply grava create/update/merge; conflitos e customs sem base ficam intactos (--force sobrescreve)'
  };
}
