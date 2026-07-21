import path from 'node:path';
import { copyIfMissing, exists } from './fs.js';
import { detectProject } from './detect.js';
import { buildManifest } from './manifest.js';
import { emit } from './emitters.js';
import { primaryStack } from './stacks.js';
import { writeBase } from './merge3.js';

function defaultLanguage(detected) {
  return detected.languages[0] ?? 'custom';
}

function makeInput(root, options, detected) {
  const pm = options.packageManager ?? detected.packageManager ?? 'pnpm';
  return {
    name: path.basename(root),
    type: options.type ?? 'custom',
    profile: options.profile ?? 'strict',
    language: options.language ?? defaultLanguage(detected),
    framework: options.framework ?? detected.framework ?? 'custom',
    packageManager: pm,
    scm: options.scm ?? 'local',
    ci: options.ci ?? 'local'
  };
}

async function writeManifest(root, manifest, dryRun) {
  const changes = [];
  for (const { file, content } of manifest) {
    const created = dryRun ? !(await exists(path.join(root, file))) : await copyIfMissing(path.join(root, file), content);
    if (created) changes.push(file);
  }
  return changes;
}

export async function initProject(root, options = {}) {
  const detected = await detectProject(root);
  const input = makeInput(root, options, detected);
  const stack = await primaryStack(root);
  const manifest = buildManifest(input, stack);
  const created = await writeManifest(root, manifest, options.dryRun);
  if (!options.dryRun) for (const entry of manifest) await writeBase(root, entry.file, entry.content);
  const emitted = await emit(root, { ide: options.ide ?? 'auto', dryRun: options.dryRun });
  return { initialized: !options.dryRun, dryRun: Boolean(options.dryRun), input, detected, created, emitted: emitted.changes };
}
