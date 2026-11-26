import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCheck, receiptCheck } from '../src/core/checks.js';
import { generateReceipt } from '../src/core/receipt.js';
import { verificationProof } from '../src/core/verification.js';
import { readRuns } from '../src/core/runs.js';
import { judgedTree, judgedContent, standing } from '../src/core/judged-tree.js';
import { treeState } from '../src/core/tree-state.js';
import { git, CATALOG, project } from './affected-fixture.js';

// Eval of develop (spec 007): the cache key named HEAD (stateId), so the
// receipt after committing exactly the checked content ran the whole suite
// again, and so did ticking criteria or writing the closing notes. The key now
// names what project commands judge (judged-tree.js).

delete process.env.NANO_SLOT_HELD;

const runsOf = async (dir) => (await readRuns(dir)).filter((run) => run.command === 'test').length;
const put = async (dir, rel, text) => {
  await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await writeFile(path.join(dir, rel), text);
};

async function checked() {
  const dir = await project(CATALOG, { green: true });
  await writeFile(path.join(dir, '.nano/project.yml'), `project:\n  name: afetados\nresources:\n  slots_dir: ${path.join(dir, '.slots').replace(/\\/g, '/')}\n  cache_verify_rate: 0\n`);
  await put(dir, 'specs/001-x/acceptance-criteria.md', '# Critérios\n\n- [ ] CA-1: algo\n');
  await put(dir, 'specs/001-x/execution-plan.md', '# Plano\n');
  await put(dir, 'CHANGELOG.md', '# Changelog\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'project');
  assert.equal((await runCheck(dir, {})).status, 'passed');
  assert.equal(await runsOf(dir), 1);
  return dir;
}

test('commit do conteúdo checado: o receipt reaproveita o verde e a prova aceita', async () => {
  const dir = await checked();
  await put(dir, 'src/c.js', 'export const c = () => 30;\n');
  assert.equal((await runCheck(dir, {})).cached, undefined, 'código novo roda');
  assert.equal(await runsOf(dir), 2);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'edita');
  const { summary } = await generateReceipt(dir, { check: await receiptCheck(dir, {}) });
  assert.equal(await runsOf(dir), 2, 'o commit não roda a suíte de novo');
  assert.equal(summary.cached?.[0]?.command, 'test');
  assert.equal((await verificationProof(dir)).proven, true, 'a prova recalcula a mesma chave');
});

test('marcar critérios e escrever notas depois do check não rodam a suíte de novo', async () => {
  const dir = await checked();
  await put(dir, 'specs/001-x/acceptance-criteria.md', '# Critérios\n\n- [x] CA-1: algo\n');
  await put(dir, 'specs/001-x/execution-plan.md', '# Plano\n\n- [x] Marco 1 entregue\n');
  await put(dir, 'specs/001-x/dod.md', '# DoD\n\n- [x] Receipt\n');
  await put(dir, 'CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n- algo\n');
  assert.equal((await runCheck(dir, {})).cached?.length, 1);
  assert.equal(await runsOf(dir), 1);
});

test('código ou dado em specs/, ou arquivo comum, mudam a chave', async () => {
  for (const [rel, text] of [['specs/001-x/tool.js', 'export default 1;\n'], ['specs/001-x/data.json', '{}\n'], ['README.md', '# leia\n'], ['docs/CHANGELOG.md', '# outro\n']]) {
    const dir = await checked();
    await put(dir, rel, text);
    assert.equal((await runCheck(dir, {})).cached, undefined, rel);
  }
});

test('projeto numa subpasta: arquivo fora dele muda a chave; nota dele não', async () => {
  const top = await mkdtemp(path.join(tmpdir(), 'nano-judged-'));
  await put(top, 'shared/lib.js', 'export const x = 1;\n');
  await put(top, 'app/src/a.js', "export { x } from '../../shared/lib.js';\n");
  await put(top, 'app/CHANGELOG.md', '# app\n');
  git(top, 'init', '-q', '-b', 'main');
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'base');
  const app = path.join(top, 'app');
  const base = await judgedTree(app);
  assert.match(base, /^[0-9a-f]{40,64}$/);
  await put(top, 'app/CHANGELOG.md', '# app\n\n- nota\n');
  assert.equal(await judgedTree(app), base, 'nota do projeto');
  await put(top, 'shared/lib.js', 'export const x = 2;\n');
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'shared');
  assert.notEqual(await judgedTree(app), base, 'código importado de fora do projeto');
});

test('sem git a chave segue o stateId', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-judged-nogit-'));
  assert.equal(await judgedTree(dir), null);
});

test('gravação exige stateId e conteúdo julgado ainda iguais (edição desfeita no meio do check)', async () => {
  const dir = await checked();
  const before = (await treeState(dir)).stateId;
  const judged = await judgedContent(dir, before);
  const kept = await standing(dir, [{ before, judged }, { before, judged: 'judged:outro' }, { before, judged: null }, { before: 'sha256:outro', judged }]);
  assert.deepEqual(kept.map((item) => item.judged), [judged, null]);
});

test('o check traz o conteúdo julgado que mediu, e o receipt usa ele nas chaves de comando', async () => {
  const dir = await checked();
  const check = await receiptCheck(dir, {});
  assert.match(check.judgedContent, /^judged:[0-9a-f]{40,64}$/);
  await put(dir, 'src/c.js', 'export const c = () => 31;\n');
  const { summary } = await generateReceipt(dir, { check });
  assert.equal(summary.cached[0].command, 'test');
});
