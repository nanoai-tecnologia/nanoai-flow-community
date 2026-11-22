import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initProject } from '../src/core/init.js';

// Git project with a tiny import graph and a catalog whose test command prints
// which test files it ran (spec 006, check --affected). Shared by the unit
// tests and the MCP parity test.

export function git(dir, ...args) {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
}

// The test command prints which files it ran, so the check result shows what
// the affected run really executed.
export const CATALOG = `commands:
  test:
    command: node run-tests.mjs
    affected_command: node run-tests.mjs {tests}
    safe: true
    heavy: true
  check:
    parallel: true
    composed_of:
      - test
  coverage:
    command: node run-tests.mjs
    safe: true
    heavy: true
`;

const SOURCES = {
  '.gitignore': '.nano/cache/\n.nano/receipts/\n.slots/\n',
  'run-tests.mjs': "const files = process.argv.slice(2);\nconsole.log(files.length ? `ran:${files.join(',')}` : 'ran:all');\n",
  'src/a.js': "import { b } from './b.js';\nexport const a = () => b();\n",
  'src/b.js': 'export const b = () => 1;\n',
  'src/c.js': 'export const c = () => 3;\n',
  'tests/a.test.js': "import { a } from '../src/a.js';\n",
  'tests/c.test.js': "import { c } from '../src/c.js';\n"
};

// `init: true` builds a full contract so the whole check can go green (the
// verification proof needs a green receipt).
export async function project(extraCatalog = CATALOG, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-affected-'));
  const resources = `resources:\n  slots_dir: ${path.join(dir, '.slots').replace(/\\/g, '/')}\n`;
  if (options.init) await initProject(dir, { yes: true });
  const projectYml = options.init ? `${await readFile(path.join(dir, '.nano/project.yml'), 'utf8')}${resources}` : `project:\n  name: afetados\n${resources}`;
  for (const [rel, content] of Object.entries({ ...SOURCES, '.nano/project.yml': projectYml, '.nano/commands.yml': extraCatalog })) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), content);
  }
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

export const commandOutput = (check) => JSON.stringify(check.checks.find((item) => item.name === 'commands:check')?.result ?? {});
