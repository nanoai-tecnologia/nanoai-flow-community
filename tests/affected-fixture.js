import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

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

// `green: true` adds the minimal contract a whole check needs to pass (the
// verification proof needs a green receipt). Written here rather than through
// initProject, so the fixture, and every test using it, does not depend on init.
const GREEN_CONTRACT = {
  '.nano/neutrality.yml': 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n',
  '.nano/observability.yml': 'schema_version: 1.0\nrequired: false\nreason: Projeto de teste.\n',
  '.nano/policies/quality.yml': 'schema_version: 1.0\nrules:\n'
};

export async function project(extraCatalog = CATALOG, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-affected-'));
  const resources = `resources:\n  slots_dir: ${path.join(dir, '.slots').replace(/\\/g, '/')}\n`;
  const contract = options.green ? GREEN_CONTRACT : {};
  const projectYml = `project:\n  name: afetados\n${resources}`;
  for (const [rel, content] of Object.entries({ ...SOURCES, ...contract, '.nano/project.yml': projectYml, '.nano/commands.yml': extraCatalog })) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), content);
  }
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

export const commandOutput = (check) => JSON.stringify(check.checks.find((item) => item.name === 'commands:check')?.result ?? {});
