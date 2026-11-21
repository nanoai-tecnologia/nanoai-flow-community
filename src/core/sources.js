import path from 'node:path';
import { listFiles } from './fs.js';
import { matchesAny } from './scope.js';
import { readQuality, excludePaths } from './policy.js';

// Which files the static gates (size limits and the secret/debug/injection
// scans) analyse.
//
// Two sources of truth, because neither covers the other's case:
//
//  1. What git hides. `listFiles` already asks git (see `visibleFiles`), so a
//     runtime cache the project gitignores (compiled Blade views under
//     `storage/framework/views/`) and submodule content never get here.
//  2. The policy's `exclude` globs, for the generated artifact that is
//     COMMITTED on purpose: a bundle the deploy consumes without running the
//     bundler (`public/js/app.js`). The `.gitignore` cannot help there, and a
//     minified bundle reads as a function hundreds of lines long.
//
// Every static gate goes through here so a file excluded from one is excluded
// from all: fixing only the size gate would leave the same file blocking the
// commit through the secret scan, for the same underlying reason.
export async function analyzableFiles(root, excludes) {
  const globs = excludes ?? excludePaths(await readQuality(root));
  const files = await listFiles(root);
  if (!globs.length) return files;
  return files.filter((file) => !matchesAny(path.relative(root, file), globs));
}
