import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkFlow, acceptFlow } from '../src/core/flow.js';
import { isNoteFile, contentTree, ritualChanges } from '../src/core/content-tree.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// Eval of develop (spec 007): 4 of 18 runs wrote the closing notes (execution
// plan, DoD, changelog) after a green check and accept answered
// verification:state, which cost another full check (the whole suite) for
// Markdown no check judges. Notes now keep the check valid; accept reports them.

const ISSUE = 'ISSUE-1';
const stale = (report) => report.gaps.some((gap) => gap.kind === 'verification:state');
const notes = (report) => report.gaps.find((gap) => gap.kind === 'verification:notes');
const plan = 'specs/001-x/execution-plan.md';

async function checkedProject() {
  const root = await flowProject();
  await put(root, plan, '# Plano\n\n- [ ] Marco 1\n');
  await put(root, 'CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n');
  commitAll(root, 'spec');
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  return root;
}

test('notas escritas depois do check verde não vencem o accept, e o accept as lista', async () => {
  const root = await checkedProject();
  await put(root, plan, '# Plano\n\n- [x] Marco 1 — entregue, medições abaixo\n\n## Medições\n\n42 ms\n');
  await put(root, 'CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n### Fixed\n- algo\n');
  await put(root, 'specs/001-x/dod.md', '# DoD\n\n- [x] Receipt gerado\n');
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(stale(report), false);
  assert.equal(report.status, 'passed');
  const notice = notes(report);
  assert.equal(notice.severity, 'low', 'aviso, não bloqueio');
  assert.deepEqual([...notice.evidence.notes].sort(), ['CHANGELOG.md', 'specs/001-x/dod.md', plan]);
  commitAll(root, 'notas');
  const committed = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(stale(committed), false, 'notas commitadas também valem');
  assert.ok(notes(committed));
});

test('sem notas novas o accept não traz aviso de notas', async () => {
  const root = await checkedProject();
  commitAll(root, 'nada novo');
  assert.equal(notes(await acceptFlow(root, { issue: ISSUE, write: false })), undefined);
});

test('notas junto de uma edição de código vencem o accept', async () => {
  const root = await checkedProject();
  await put(root, 'CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n- algo\n');
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(stale(report), true);
  assert.equal(notes(report), undefined);
});

test('apagar uma nota depois do check vence o accept', async () => {
  const root = await checkedProject();
  await rm(path.join(root, plan));
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), true);
});

test('código ou dado dentro de specs/ não é nota', async () => {
  const root = await checkedProject();
  await put(root, 'specs/001-x/tool.js', 'export default 1;\n');
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), true);
});

// Tree with one extra entry, written through a throwaway index (no symlink on disk).
function withEntry(root, tree, mode, oid, rel) {
  const env = { ...process.env, GIT_INDEX_FILE: path.join(root, '.git', 'nano-test-index') };
  const git = (...args) => execFileSync('git', args, { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  git('read-tree', tree);
  git('update-index', '--add', '--cacheinfo', `${mode},${oid},${rel}`);
  return git('write-tree');
}

test('symlink com nome de nota não é nota', async () => {
  const root = await checkedProject();
  const before = await contentTree(root);
  const target = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: root, input: '../../src/app.js' }).toString().trim();
  const link = withEntry(root, before, '120000', target, 'specs/001-x/link.md');
  assert.deepEqual(await ritualChanges(root, before, link), { only: false, notes: [] });
  const text = withEntry(root, before, '100644', target, 'specs/001-x/link.md');
  assert.deepEqual(await ritualChanges(root, before, text), { only: true, notes: ['specs/001-x/link.md'] }, 'o mesmo conteúdo como arquivo comum é nota');
});

test('isNoteFile: só Markdown de spec (fora os critérios) e o changelog da raiz', () => {
  for (const rel of ['specs/001-x/execution-plan.md', 'specs/001-x/dod.md', 'specs/001-x/spec.md', 'specs/001-x/notas/medicoes.md', 'CHANGELOG.md', 'changelog.md']) {
    assert.equal(isNoteFile(rel), true, rel);
  }
  for (const rel of [
    'specs/001-x/acceptance-criteria.md', 'specs/001-x/sub/acceptance-criteria.md', 'specs/001-x/Acceptance-Criteria.md',
    'specs/001-x/trace-input.json', 'specs/001-x/tool.js', 'specs/001-x/data.json', 'specs/README.md',
    'docs/CHANGELOG.md', 'tests/fixtures/specs/001-x/plan.md', 'Specs/001-x/plan.md', '.nano/work-items/WI-1-x.md', 'README.md'
  ]) {
    assert.equal(isNoteFile(rel), false, rel);
  }
});
