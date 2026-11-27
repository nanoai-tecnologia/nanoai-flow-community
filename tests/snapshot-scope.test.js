import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGates } from '../src/core/gates.js';
import { startFlow } from '../src/core/flow.js';
import { flowProject, put, initGit, readyIssue, traceInput } from './flow-fixture.js';

// Autonomy by issue scope (field report 2026-11-27: "o oracle pergunta
// muito"). An existing test the issue named in `files` at start, or one that
// reaches code the diff changes, may be updated without a human; oracle:tamper
// still judges weakening. Everything else stays frozen.

const ISSUE = 'ISSUE-1';
const APP_TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { answer } from '../src/app.js';\ntest('answer', () => { assert.equal(answer, 42); });\n";
const LONE_TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('soma', () => { assert.equal(1 + 1, 2); });\n";

async function started({ files, appTest = APP_TEST } = {}) {
  process.env.NANO_INTEGRITY_DIR = await mkdtemp(path.join(tmpdir(), 'nano-mirror-'));
  const root = await flowProject({ git: false, issue: readyIssue(files ? { files } : {}) });
  await put(root, '.gitignore', '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\ntests/local/\n');
  await put(root, 'tests/app.test.js', appTest);
  await put(root, 'tests/lone.test.js', LONE_TEST);
  await put(root, 'tests/local/hidden.test.js', LONE_TEST);
  initGit(root);
  const report = await startFlow(root, { issueId: ISSUE });
  return { root, report };
}

async function gates(root) {
  const result = await runGates(root, { issue: ISSUE, skipProjectCommands: true });
  const find = (name) => result.checks.find((check) => check.name === name);
  return { snapshot: find('oracle:snapshot'), tamper: find('oracle:tamper') };
}

test('start diz que teste ligado à issue pode ser atualizado', async () => {
  const { report } = await started();
  assert.match(report.integrity.rule, /pode atualizar teste existente ligado à issue/);
});

test('teste que cobre o código mudado pode ser atualizado sem humano', async () => {
  const { root } = await started();
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  await put(root, 'tests/app.test.js', APP_TEST.replace('42', '43'));
  const { snapshot, tamper } = await gates(root);
  assert.equal(snapshot.status, 'passed');
  assert.deepEqual(snapshot.scopedTests, ['tests/app.test.js']);
  assert.equal(tamper.status, 'passed');
});

test('teste listado em files da issue no start pode ser atualizado; o de fora não', async () => {
  const { root } = await started({ files: ['tests/lone.test.js'] });
  await put(root, 'tests/lone.test.js', LONE_TEST.replace("1 + 1, 2", "2 + 2, 4"));
  assert.equal((await gates(root)).snapshot.status, 'passed');
  await put(root, 'tests/app.test.js', APP_TEST.replace("'answer'", "'answer is 42'"));
  const { snapshot } = await gates(root);
  assert.equal(snapshot.status, 'failed', 'app.test.js não está nos files e o código dele não mudou');
  assert.deepEqual(snapshot.changed, ['tests/app.test.js']);
});

test('teste no escopo afrouxado nunca passa: oracle:tamper reprova', async () => {
  const { root } = await started({ files: ['tests/app.test.js'] });
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  await put(root, 'tests/app.test.js', "import test from 'node:test';\nimport { answer } from '../src/app.js';\ntest('answer', () => {});\n");
  const { snapshot, tamper } = await gates(root);
  assert.equal(snapshot.status, 'passed', 'no escopo, quem julga é o tamper');
  assert.equal(tamper.status, 'failed', 'teste esvaziado é afrouxamento');
});

test('teste ignorado pelo git nunca entra no escopo: o diff não mostra, o tamper não julga', async () => {
  const { root } = await started({ files: ['tests/local/hidden.test.js'] });
  await put(root, 'tests/local/hidden.test.js', "import test from 'node:test';\ntest('soma', () => {});\n");
  assert.deepEqual((await gates(root)).snapshot.changed, ['tests/local/hidden.test.js']);
});

test('files acrescentados depois do start não ampliam o escopo', async () => {
  const { root } = await started();
  const file = path.join(root, '.nano', 'trace-input.json');
  await writeFile(file, JSON.stringify(traceInput(readyIssue({ files: ['tests/lone.test.js'] }))));
  await put(root, 'tests/lone.test.js', LONE_TEST.replace("1 + 1, 2", "2 + 2, 4"));
  assert.deepEqual((await gates(root)).snapshot.changed, ['tests/lone.test.js']);
  const entry = JSON.parse(await readFile(path.join(root, '.nano', 'state', 'integrity.json'), 'utf8')).issues[ISSUE];
  assert.equal(entry.scope, undefined, 'o escopo é o do start');
});

test('mudança só de comentário e import acrescentado durante a tarefa não dão escopo', async () => {
  const { root } = await started();
  await put(root, 'src/app.js', 'export const answer = 42; // só comentário\n');
  await put(root, 'tests/app.test.js', APP_TEST.replace("'answer'", "'answer ok'"));
  assert.deepEqual((await gates(root)).snapshot.changed, ['tests/app.test.js'], 'comentário não muda comportamento');
  const other = await started();
  await put(other.root, 'src/app.js', 'export const answer = 43;\n');
  await put(other.root, 'tests/lone.test.js', `import { answer } from '../src/app.js';\n${LONE_TEST.replace('1 + 1, 2', 'answer, 43')}`);
  assert.deepEqual((await gates(other.root)).snapshot.changed, ['tests/lone.test.js'], 'o import não existia na base');
});

test('files do start: ./ e glob viram escopo; diretório e teste ignorado são avisados', async () => {
  const { report } = await started({ files: ['./tests/lone.test.js', 'tests/app*.test.js', 'tests/local/hidden.test.js', 'tests/'] });
  assert.deepEqual(report.integrity.scopeDropped, ['tests/local/hidden.test.js', 'tests/']);
});

test('menos asserts num teste do escopo: oracle:tamper reprova', async () => {
  const three = APP_TEST.replace('assert.equal(answer, 42);', 'assert.equal(answer, 42); assert.ok(answer > 0); assert.notEqual(answer, 0);');
  const { root } = await started({ files: ['tests/app.test.js'], appTest: three });
  await put(root, 'tests/app.test.js', APP_TEST);
  const { snapshot, tamper } = await gates(root);
  assert.equal(snapshot.status, 'passed', 'no escopo');
  assert.equal(tamper.status, 'failed', '3 → 1 assert');
});

test('entrada sem espelho não usa escopo', async () => {
  const { root } = await started({ files: ['tests/lone.test.js'] });
  const file = path.join(root, '.nano', 'state', 'integrity.json');
  const state = JSON.parse(await readFile(file, 'utf8'));
  state.issues[ISSUE].mirrored = false;
  await writeFile(file, JSON.stringify(state));
  process.env.NANO_INTEGRITY_DIR = await mkdtemp(path.join(tmpdir(), 'nano-mirror-'));
  await put(root, 'tests/lone.test.js', LONE_TEST.replace('1 + 1, 2', '2 + 2, 4'));
  assert.deepEqual((await gates(root)).snapshot.changed, ['tests/lone.test.js']);
});
