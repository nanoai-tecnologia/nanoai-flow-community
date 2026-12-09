// Directories a project generates rather than authors: build output, installed
// dependencies and engine bookkeeping. The checkout does not carry them (they
// are gitignored — a path the project gitignores is a local artifact, see
// context.js), and a fresh walk regenerates them, so they are never source.
// Shared by oracle-files.js (what the oracle snapshot hashes) and stacks.js
// (where it detects stacks and scopes context files) so the two skip lists
// cannot drift apart again — a drift that let the context emit descend into
// `.next/` and scope AGENTS.md/CLAUDE.md there, failing `context:lockfile`.
export const GENERATED_DIRS = new Set([
  '.git', 'node_modules', '.worktrees', 'vendor',
  'dist', 'build', 'out', 'coverage', 'target',
  '.next', '.nuxt', '.turbo', '.cache', '.gradle',
  '.venv', 'venv', '__pycache__', '.tox', '.pytest_cache', '.mypy_cache',
]);
