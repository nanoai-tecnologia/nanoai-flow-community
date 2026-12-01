import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { gitRun } from './git.js';

// Temporary copy of the tree where diff mutants run (spec 007, B2, RF-B2-4).
// Tracked and untracked (not ignored) files are copied; dependency directories
// git ignores are linked. The copy is a git repository of its own with a single
// snapshot, so tests that ask git about the project they run in still work,
// without touching the user's repository, index or refs.

const COPY_BATCH = 64;
// Dependency directories a test run needs and git ignores: linked, not copied.
const LINKED = new Set(['node_modules', 'vendor', '.venv', 'venv', 'bower_components', 'jspm_packages']);
const IDENTITY = ['-c', 'user.name=nano-engine', '-c', 'user.email=nano-engine@localhost', '-c', 'commit.gpgsign=false'];

// The linked dependency directories are excluded first: git must never walk
// into them through the link, whatever the project's own ignore rules say.
async function initRepository(dir) {
  await gitRun(dir, ['init', '-q']);
  await fs.mkdir(path.join(dir, '.git', 'info'), { recursive: true }).catch(() => {});
  await fs.writeFile(path.join(dir, '.git', 'info', 'exclude'), [...LINKED].map((name) => `/${name}/\n/${name}\n`).join('')).catch(() => {});
  await gitRun(dir, ['add', '-A']);
  await gitRun(dir, [...IDENTITY, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'nano mutation base']);
}

async function copyFiles(root, dir, files) {
  for (let start = 0; start < files.length; start += COPY_BATCH) {
    await Promise.all(files.slice(start, start + COPY_BATCH).map(async (rel) => {
      const target = path.join(dir, rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(path.join(root, rel), target).catch(() => {});
    }));
  }
}

async function linkDependencies(root, dir, links) {
  const ignored = await gitRun(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']);
  const names = String(ignored.stdout ?? '').split('\0').map((entry) => entry.replace(/\/$/, '')).filter((name) => LINKED.has(name));
  for (const name of names) {
    const link = path.join(dir, name);
    await fs.symlink(path.join(root, name), link, process.platform === 'win32' ? 'junction' : 'dir').then(() => links.push(link), () => {});
  }
}

/** Temporary copy of the tree (tracked + untracked, not ignored) with dependency dirs linked; a failure removes it. */
export async function makeWorkspace(root) {
  const space = { dir: await fs.mkdtemp(path.join(os.tmpdir(), 'nano-mutation-')), links: [] };
  try {
    const listed = await gitRun(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    await copyFiles(root, space.dir, [...new Set(String(listed.stdout ?? '').split('\0').filter(Boolean))]);
    await linkDependencies(root, space.dir, space.links);
    await initRepository(space.dir);
    return space;
  } catch (error) {
    await dropWorkspace(space);
    throw error;
  }
}

const unlinkOne = (link) => fs.unlink(link).catch(() => fs.rmdir(link)).then(() => true, (error) => error.code === 'ENOENT');

// Links go first and alone — the recorded ones and any other link at the top
// of the copy (a junction included): removing the copy must never walk into
// the real dependencies. A link that will not go keeps the copy on disk.
export async function dropWorkspace(space) {
  const entries = await fs.readdir(space.dir, { withFileTypes: true }).catch(() => []);
  const links = new Set([...space.links, ...entries.filter((entry) => entry.isSymbolicLink()).map((entry) => path.join(space.dir, entry.name))]);
  const removed = await Promise.all([...links].map(unlinkOne));
  if (removed.every(Boolean)) await fs.rm(space.dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
