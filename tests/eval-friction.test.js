import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkFlow, acceptFlow } from '../src/core/flow.js';
import { lastCheck, codeGreen } from '../src/core/flow-state.js';
import { tierContext } from '../src/core/accept-tier.js';
import { emit } from '../src/core/emitters.js';
import { inProgress } from '../src/core/workflow-progress.js';
import { measure, tierGap } from '../src/core/tier.js';
import { contextFreshGate, DERIVED } from '../src/core/context.js';
import { INDEX } from '../src/core/memory.js';
import { createWorkItem } from '../src/core/work-items.js';
import { flowProject, readyIssue, put, commitAll } from './flow-fixture.js';

// Spec 007, eval follow-up (1.9.3): friction the engine itself caused, found by
// auditing every gap and failed check of the eval runs (1.6.2 → 1.9.2).

const ISSUE = 'ISSUE-1';
const stale = (report) => report.gaps.some((gap) => gap.kind === 'verification:state');
const gapKinds = (report) => report.gaps.map((gap) => gap.kind);

async function editIssue(root, change) {
  const file = path.join(root, '.nano/trace-input.json');
  const input = JSON.parse(await readFile(file, 'utf8'));
  change(input.issues[0]);
  await put(root, '.nano/trace-input.json', JSON.stringify(input));
}

test('check rápido depois do completo, no mesmo estado, não apaga o conteúdo que o completo viu', async () => {
  const root = await flowProject();
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  const full = (await lastCheck(root)).contentTree;
  assert.ok(full);
  assert.equal((await checkFlow(root, { issue: ISSUE, skipProjectCommands: true })).status, 'passed');
  assert.equal((await lastCheck(root)).contentTree, full, 'mesma árvore: o conteúdo segue valendo');
  await editIssue(root, (issue) => { issue.acceptanceCriteria[0].checked = true; });
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), false);
});

test('check rápido de outra árvore não herda o conteúdo do completo', async () => {
  const root = await flowProject();
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  assert.equal((await checkFlow(root, { issue: ISSUE, skipProjectCommands: true })).status, 'passed');
  assert.equal((await lastCheck(root)).contentTree, undefined);
  await editIssue(root, (issue) => { issue.acceptanceCriteria[0].checked = true; });
  assert.equal(stale(await acceptFlow(root, { issue: ISSUE, write: false })), true, 'sem conteúdo verificado, marcar depois exige check');
});

test('check vermelho só pelo quadro (sem responsável) vale para o código: atribuir não exige outro check', async () => {
  const root = await flowProject({ issue: readyIssue({ column: 'Doing', columnHistory: ['Ready', 'Doing'] }) });
  const check = await checkFlow(root, { issue: ISSUE });
  assert.equal(check.status, 'failed');
  assert.deepEqual(check.failed.map((item) => item.name), ['capability:accept']);
  assert.ok((await lastCheck(root)).contentTree, 'só o accept reprovou: o código foi verificado');
  assert.ok(gapKinds(await acceptFlow(root, { issue: ISSUE, write: false })).includes('started-without-assignee'), 'o accept segue julgando o quadro');
  await editIssue(root, (issue) => { issue.assignees = ['agent']; });
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(stale(report), false);
  assert.equal(gapKinds(report).includes('started-without-assignee'), false);
});

test('check vermelho por comando do projeto continua sem gravar conteúdo', async () => {
  const root = await flowProject({ issue: readyIssue({ column: 'Doing', columnHistory: ['Ready', 'Doing'] }) });
  await put(root, '.nano/commands.yml', 'commands:\n  check:\n    command: node -e "process.exit(1)"\n    safe: true\n');
  commitAll(root, 'check vermelho');
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'failed');
  assert.equal((await lastCheck(root)).contentTree, undefined);
});

test('coluna entre Doing e Done (Review) é trabalho em andamento', async () => {
  const workflow = { sequence: ['Planning', 'Doing', 'Review', 'QA', 'Done'], doingStates: ['doing'], doneStates: ['done'] };
  assert.equal(inProgress(workflow, 'Review'), true);
  assert.equal(inProgress(workflow, 'qa'), true);
  assert.equal(inProgress(workflow, 'Doing'), true);
  assert.equal(inProgress(workflow, 'Planning'), false);
  assert.equal(inProgress(workflow, 'Done'), false);
  assert.equal(inProgress(workflow, 'Limbo'), false);
  assert.equal(inProgress({ ...workflow, sequence: [] }, 'Review'), false, 'sem sequência, só os doingStates');
  const issue = readyIssue({ column: 'Review', columnHistory: ['Ready', 'Doing', 'Review'], assignees: ['agent'] });
  const root = await flowProject({ issue });
  await editIssue(root, () => {});
  const file = path.join(root, '.nano/trace-input.json');
  const input = JSON.parse(await readFile(file, 'utf8'));
  input.workflow.sequence = ['Backlog', 'Ready', 'Doing', 'Review', 'Done'];
  await put(root, '.nano/trace-input.json', JSON.stringify(input));
  assert.equal(gapKinds(await acceptFlow(root, { issue: ISSUE, write: false, runTests: false })).includes('started-not-in-doing'), false);
});

test('tamanho do tier: só código, testes e config; contabilidade, quadro, spec e cópias emitidas ficam de fora', () => {
  const diff = { files: [
    { path: 'src/a.js', added: 5, deleted: 1 }, { path: 'tests/specs/x.test.js', added: 9, deleted: 0 },
    { path: '.nano/cache/check-results/a.json', added: 2, deleted: 0 }, { path: '.nano\\memory\\index.md', added: 6, deleted: 0 },
    { path: '.nano/trace-input.json', added: 100, deleted: 0 }, { path: 'specs/004-x/spec.md', added: 30, deleted: 0 },
    { path: '.nano/work-items/WI-1-x.md', added: 20, deleted: 0 }, { path: 'AGENTS.md', added: 2, deleted: 0 },
    { path: '.github/workflows/ci.yml', added: 1, deleted: 0 }
  ], lines: 176 };
  const ceremony = { sensitive_paths: ['.github/workflows/**'], tiers: {} };
  assert.deepEqual(measure(diff, ceremony, ['AGENTS.md']), { files: 3, lines: 16, sensitive: ['.github/workflows/ci.yml'] });
  assert.equal(measure(diff, ceremony).files, 4, 'cópia emitida só sai quando é cópia');
  const policy = { default_tier: 'standard', sensitive_paths: [], tiers: { trivial: { max_files: 3, max_lines: 60, allow_sensitive: false }, standard: { max_files: 15, max_lines: 600 }, complex: {} } };
  const noisy = { files: Array.from({ length: 20 }, (_, index) => ({ path: `.nano/cache/check-results/${index}.json`, added: 40, deleted: 0 })), lines: 800 };
  assert.equal(tierGap('I-1', 'standard', noisy, policy), null, 'cache do engine não sobe o tier');
});

test('context:fresh: índice de memória citado e ainda não gerado não é citação velha', async () => {
  assert.ok(DERIVED.has(INDEX), 'mesmo caminho do memory.js');
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-fresh-'));
  await mkdir(path.join(dir, '.nano', 'model'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'model', 'rules.md'), '# Regras\n\nMemória sob demanda: `.nano/memory/index.md`. Veja `src/sumiu.js`.\n');
  const gate = await contextFreshGate(dir, { rules: {} });
  assert.equal(gate.status, 'failed');
  assert.deepEqual([...new Set(gate.findings.map((item) => item.cited))], ['src/sumiu.js'], 'só o arquivo do projeto é cobrado');
});

test('work item sem spec é recusado quando require_spec_link está ligado', async () => {
  const root = await flowProject({ git: false });
  await createWorkItem(root, 'livre', {});
  await put(root, '.nano/policies/architecture.yml', 'schema_version: 1.0\nrules:\n  require_spec_link:\n    enabled: true\n');
  await assert.rejects(createWorkItem(root, 'sem spec', {}), /require_spec_link/);
  await put(root, 'specs/001-x/spec.md', '# x\n');
  const item = await createWorkItem(root, 'com spec', { spec: '001-x' });
  assert.equal(item.spec, '001-x');
});

test('código dentro de specs/ ou .nano/ conta no tier; só documento e dado saem', () => {
  const diff = { files: [
    { path: 'specs/004-x/helper.js', added: 50, deleted: 0 }, { path: '.nano/cache/x.mjs', added: 20, deleted: 0 },
    { path: '.nano/state/run.sh', added: 5, deleted: 0 }, { path: 'Specs/004-x/spec.md', added: 30, deleted: 0 },
    { path: '.NANO/cache/a.json', added: 3, deleted: 0 }
  ], lines: 108 };
  assert.deepEqual(measure(diff, { sensitive_paths: [] }), { files: 3, lines: 75, sensitive: [] });
});

test('codeGreen: só gaps de quadro e tier no capability:accept deixam o check valer para o código', () => {
  const accept = (gaps) => ({ name: 'capability:accept', status: 'failed', gaps });
  const board = { kind: 'started-without-assignee', severity: 'high' };
  assert.equal(codeGreen({ status: 'passed' }), true);
  assert.equal(codeGreen({ status: 'failed', checks: [accept([board, { kind: 'tier-underdeclared', severity: 'blocker' }])] }), true);
  assert.equal(codeGreen({ status: 'failed', checks: [accept([board, { kind: 'acceptance-unverified', severity: 'blocker' }])] }), false, 'teste de critério vermelho');
  assert.equal(codeGreen({ status: 'failed', checks: [accept([board]), { name: 'oracle:tamper', status: 'failed' }] }), false);
  assert.equal(codeGreen({ status: 'failed', checks: [accept([board]), { name: 'capability:trace', status: 'failed' }] }), false);
  assert.equal(codeGreen({ status: 'failed', checks: [accept([])] }), false, 'vermelho sem gap conhecido não vale');
  assert.equal(codeGreen({ status: 'failed', checks: [] }), false);
});

test('inProgress: sem coluna de concluído, ou concluído antes de andamento, nada entre os dois', () => {
  const base = { doingStates: ['doing'], doneStates: ['done'] };
  assert.equal(inProgress({ ...base, sequence: ['Doing', 'Released'] }, 'Released'), false);
  assert.equal(inProgress({ ...base, sequence: ['Done', 'Doing', 'Review'] }, 'Review'), false);
  assert.equal(inProgress({ ...base, sequence: ['Doing', 'Review', 'Done'] }, 'REVIEW'), true);
});

test('tierContext: cópia emitida intacta sai do tamanho; editada à mão conta', async () => {
  const root = await flowProject();
  await put(root, '.nano/model/rules.md', '# Regras\n\nUse o check.\n');
  await emit(root, { ide: 'agents' });
  const generated = (await tierContext(root, { measureIssue: ISSUE })).generated;
  assert.ok(generated.includes('AGENTS.md'), JSON.stringify(generated));
  await put(root, 'AGENTS.md', '# editado à mão\n');
  assert.equal((await tierContext(root, { measureIssue: ISSUE })).generated.includes('AGENTS.md'), false);
});

test('diff da tarefa em projeto numa subpasta do repositório: caminhos relativos à raiz do projeto', async () => {
  const repo = await flowProject();
  await put(repo, 'pkg/src/a.js', 'export const a = 1;\n');
  commitAll(repo, 'pkg');
  await put(repo, 'pkg/src/a.js', 'export const a = 2;\n');
  await put(repo, 'pkg/src/b.js', 'export const b = 1;\n');
  await put(repo, 'fora.js', 'x\n');
  const { taskDiff, baseContent } = await import('../src/core/diff.js');
  const root = path.join(repo, 'pkg');
  const diff = await taskDiff(root, 'HEAD');
  assert.deepEqual(diff.files.map((file) => file.path.split(path.sep).join('/')).sort(), ['src/a.js', 'src/b.js']);
  assert.equal(await baseContent(root, diff.base, 'src/a.js'), 'export const a = 1;\n');
});

test('contentTree vê arquivo reescrito no mesmo segundo do índice e com o mesmo tamanho (racy git)', async () => {
  const { utimes } = await import('node:fs/promises');
  const { initGit } = await import('./flow-fixture.js');
  const { contentTree } = await import('../src/core/content-tree.js');
  const root = await flowProject({ git: false });
  const past = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
  const app = path.join(root, 'src/app.js');
  await utimes(app, past, past);
  initGit(root);
  const before = await contentTree(root);
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  await utimes(app, past, past);
  await utimes(path.join(root, '.git', 'index'), past, past);
  assert.notEqual(await contentTree(root), before, 'mesmo tamanho e mtime: só a regra racy do índice obriga a reler');
});
