import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkFlow, acceptFlow } from '../src/core/flow.js';
import { cacheable } from '../src/core/check-cache.js';
import { traceInput } from './flow-fixture.js';

// A project in a subfolder of a larger repository may import code from outside
// it (shared libraries of a monorepo). The stateId sees the project only; the
// content tree now covers the repository, so an outside edit after the check
// is a tree no check saw.

const ISSUE = 'ISSUE-1';
const stale = (report) => report.gaps.some((gap) => gap.kind === 'verification:state');
const git = (root, ...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();

async function put(root, rel, text) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}

const FILES = {
  'shared/lib.js': 'export const x = 1;\n',
  'app/.nano/project.yml': 'name: app\n',
  'app/.nano/neutrality.yml': 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n',
  'app/.nano/observability.yml': 'schema_version: 1.0\nrequired: false\nreason: Projeto de teste.\n',
  'app/.nano/policies/quality.yml': 'schema_version: 1.0\nrules:\n',
  'app/.nano/commands.yml': 'commands:\n  check:\n    command: node -e "process.exit(0)"\n    safe: true\n',
  'app/.nano/trace-input.json': JSON.stringify(traceInput()),
  'app/.gitignore': '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\n',
  'app/src/app.js': "export { x } from '../../shared/lib.js';\n",
  'app/CHANGELOG.md': '# app\n'
};

async function monorepo() {
  const top = await mkdtemp(path.join(tmpdir(), 'nano-mono-'));
  for (const [rel, text] of Object.entries(FILES)) await put(top, rel, text);
  git(top, 'init', '-q', '-b', 'main');
  git(top, 'config', 'user.email', 't@t');
  git(top, 'config', 'user.name', 't');
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'base');
  const app = path.join(top, 'app');
  assert.equal((await checkFlow(app, { issue: ISSUE })).status, 'passed');
  return { top, app };
}

test('projeto em subpasta: código de fora editado depois do check vence o accept', async () => {
  const { top, app } = await monorepo();
  assert.equal(stale(await acceptFlow(app, { issue: ISSUE, write: false })), false, 'nada mudou');
  await put(top, 'shared/lib.js', 'export const x = 2;\n');
  assert.equal(stale(await acceptFlow(app, { issue: ISSUE, write: false })), true, 'edição fora, sem commit');
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'shared');
  assert.equal(stale(await acceptFlow(app, { issue: ISSUE, write: false })), true, 'edição fora, commitada');
});

test('projeto em subpasta: nota do próprio projeto depois do check não vence o accept', async () => {
  const { app } = await monorepo();
  await put(app, 'CHANGELOG.md', '# app\n\n- nota\n');
  assert.equal(stale(await acceptFlow(app, { issue: ISSUE, write: false })), false);
});

test('comando que lê metadado do git só entra no cache com cache: true', () => {
  for (const command of ['npx commitlint --from HEAD~1', 'git log -1 --format=%s', 'npx semantic-release --dry-run', 'node tools/release-please.mjs']) {
    assert.equal(cacheable('lint', { command, safe: true }), false, command);
    assert.equal(cacheable('lint', { command, safe: true, cache: true }), true, `${command} com cache: true`);
  }
  assert.equal(cacheable('test', { command: 'node tools/test-suite.mjs', safe: true }), true);
  assert.equal(cacheable('test', { command: 'node tools/digit.mjs', safe: true }), true, 'palavra inteira');
});
