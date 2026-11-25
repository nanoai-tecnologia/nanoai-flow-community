import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { treeState } from '../src/core/tree-state.js';
import { checkFlow, acceptFlow } from '../src/core/flow.js';
import { lastCheck } from '../src/core/flow-state.js';
import { contentTree, isMarkingFile, unmarked } from '../src/core/content-tree.js';
import { secretScan } from '../src/core/scan.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// Spec 007, eval follow-up: accept compares content, not the commit sha. The
// eval showed accept failing with verification:state after a green check in 12
// of 16 runs, only because the agent committed or ticked criteria afterwards.

const ISSUE = 'ISSUE-1';
const stale = (report) => report.gaps.some((gap) => gap.kind === 'verification:state');
const spec = 'specs/001-x/acceptance-criteria.md';

async function checkedProject() {
  const root = await flowProject();
  await put(root, spec, '# Critérios\n\n- [ ] CA-1: texto ajustado\n');
  commitAll(root, 'spec');
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  return root;
}

async function markCriteria(root) {
  await put(root, spec, '# Critérios\n\n- [x] CA-1: texto ajustado\n');
  const file = path.join(root, '.nano/trace-input.json');
  await put(root, '.nano/trace-input.json', (await readFile(file, 'utf8')).replace('"checked":false', '"checked":true'));
}

test('check verde grava a árvore de conteúdo junto do stateId', async () => {
  const root = await checkedProject();
  const last = await lastCheck(root);
  assert.match(last.contentTree, /^[0-9a-f]{40,64}$/);
  assert.equal(last.contentTree, await contentTree(root));
});

test('commit do conteúdo que o check viu não vence o accept', async () => {
  const root = await checkedProject();
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  const before = (await treeState(root)).stateId;
  commitAll(root, 'edita');
  assert.notEqual((await treeState(root)).stateId, before, 'o stateId muda com o HEAD');
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), false);
});

test('marcar critérios (checkbox e checked) depois do check não vence o accept', async () => {
  const root = await checkedProject();
  await markCriteria(root);
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), false);
  commitAll(root, 'marca');
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), false, 'marcar e commitar também vale');
});

test('mudar o texto de um critério depois do check vence o accept', async () => {
  const root = await checkedProject();
  await put(root, spec, '# Critérios\n\n- [x] CA-1: outro critério\n');
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(stale(report), true);
  const gap = report.gaps.find((item) => item.kind === 'verification:state');
  assert.ok(gap.evidence.currentContent, 'a evidência traz as duas árvores de conteúdo');
});

test('marcar critérios junto de uma edição de código vence o accept', async () => {
  const root = await checkedProject();
  await markCriteria(root);
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), true);
});

test('check vermelho não grava conteúdo: commit depois dele segue vencendo o accept', async () => {
  const root = await flowProject();
  await put(root, '.nano/commands.yml', 'commands:\n  check:\n    command: node -e "process.exit(1)"\n    safe: true\n');
  commitAll(root, 'check vermelho');
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'failed');
  assert.equal((await lastCheck(root)).contentTree, undefined);
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  commitAll(root, 'edita');
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), true);
});

test('isMarkingFile e unmarked: só critérios, só marcações', () => {
  assert.equal(isMarkingFile('specs/007-x/acceptance-criteria.md'), true);
  assert.equal(isMarkingFile('.nano/trace-input.json'), true);
  assert.equal(isMarkingFile('pkg/.nano/work-items/WI-1-x.md'), true);
  assert.equal(isMarkingFile('specs/007-x/spec.md'), false);
  assert.equal(isMarkingFile('tests/fixtures/acceptance.md'), false);
  assert.equal(unmarked('a/acceptance-criteria.md', '- [x] A\r\n* [X] B\n'), unmarked('a/acceptance-criteria.md', '- [ ] A\n* [ ] B\n'));
  assert.notEqual(unmarked('a/acceptance-criteria.md', '- [x] A\n'), unmarked('a/acceptance-criteria.md', '- [ ] B\n'));
  const json = (checked, ref) => JSON.stringify({ issues: [{ acceptanceCriteria: [{ id: 'CA-1', checked, testCommandRef: ref }] }] });
  assert.equal(unmarked('t/trace-input.json', json(true, 'test')), unmarked('t/trace-input.json', json(false, 'test')));
  assert.notEqual(unmarked('t/trace-input.json', json(true, 'test')), unmarked('t/trace-input.json', json(false, 'lint')), 'trocar o comando não é marcação');
  assert.equal(unmarked('t/trace-input.json', '{quebrado'), null);
});

test('secret-scan ignora a contabilidade do engine mesmo sem .gitignore', async () => {
  const root = await flowProject();
  await put(root, '.gitignore', '');
  const value = 'aB3dE5fG7hJ9' + 'kL1mN3pQ5rS7tU9vW1xY';
  await put(root, '.nano/state/flow.json', `{"digest": "${value}"}\n`);
  await put(root, 'START.json', `{"digest": "${value}"}\n`);
  assert.equal((await secretScan(root)).status, 'passed', 'arquivo do engine não é segredo do projeto');
  await put(root, 'src/config.json', `{"token": "${value}"}\n`);
  const scan = await secretScan(root);
  assert.equal(scan.status, 'failed');
  assert.deepEqual(scan.findings.map((item) => item.file), [path.join('src', 'config.json')]);
});
