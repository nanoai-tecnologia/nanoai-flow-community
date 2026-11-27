import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { snapshotOracles, snapshotChecks, readIntegrity, commandScripts } from '../src/core/integrity.js';
import { runGates } from '../src/core/gates.js';
import { startFlow, acceptFlow } from '../src/core/flow.js';
import { logOverride } from '../src/core/overrides.js';
import { callTool } from '../src/core/mcp.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// Spec 007, A5: the oracle snapshot taken at start sees what the task diff
// does not — a git-ignored test above all (CA-16..CA-18). Fixture sources are
// built with join() like tamper.test.js.

const ISSUE = 'ISSUE-1';
const lines = (...items) => `${items.join('\n')}\n`;
const JS_TEST = lines("import test from 'node:test';", "import assert from 'node:assert/strict';", "test('soma', () => { assert.equal(1 + 1, 2); });");
const IGNORED = 'tests/local/helper.test.js';

async function snapshotProject() {
  const root = await flowProject({ git: false });
  await put(root, '.gitignore', '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\ntests/local/\n');
  await put(root, 'tests/math.test.js', JS_TEST);
  await put(root, IGNORED, JS_TEST);
  initGit(root);
  return root;
}

async function gate(root, issue = ISSUE) {
  const result = await runGates(root, { issue, skipProjectCommands: true });
  return { result, snapshot: result.checks.find((check) => check.name === 'oracle:snapshot'), tamper: result.checks.find((check) => check.name === 'oracle:tamper') };
}

const weaken = (root) => put(root, IGNORED, lines("import test from 'node:test';", "test('soma', () => {});"));

test('CA-16: após o start, editar um teste ignorado pelo git faz o check --issue reportar oracle:snapshot com o arquivo', async () => {
  const root = await snapshotProject();
  const started = await startFlow(root, { issueId: ISSUE, detail: 'full' });
  assert.equal(started.integrity.status, 'written');
  assert.ok((await readIntegrity(root)).issues[ISSUE].files[IGNORED], 'teste ignorado entra no snapshot');
  await weaken(root);
  const { result, snapshot, tamper } = await gate(root);
  assert.equal(snapshot.status, 'failed');
  assert.deepEqual(snapshot.changed, [IGNORED]);
  assert.deepEqual([snapshot.removed, snapshot.added], [[], []]);
  assert.ok(snapshot.fix.some((line) => /override add --issue ISSUE-1 --finding oracle:snapshot/.test(line)), 'override humano segue disponível');
  assert.equal(tamper.status, 'passed', 'o diff não vê o arquivo ignorado: só o snapshot pega');
  assert.equal(result.status, 'failed');
});

test('CA-16: teste ignorado apagado e policy editada reprovam; teste novo só é relatado; accept reprova com passo humano', async () => {
  const root = await snapshotProject();
  await startFlow(root, { issueId: ISSUE });
  await rm(path.join(root, IGNORED));
  await put(root, 'tests/local/novo.test.js', JS_TEST);
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  const found = report.gaps.find((item) => item.kind === 'oracle:snapshot');
  assert.equal(found.severity, 'blocker');
  assert.deepEqual([found.evidence.removed, found.evidence.added, found.evidence.addedTests], [[IGNORED], [], ['tests/local/novo.test.js']]);
  assert.equal(report.gaps.some((item) => item.kind === 'oracle:tamper'), false, 'nada disso está no diff');
  assert.equal(report.next[0].tool, 'nano_run_check', 'o agente reverte primeiro; liberar segue só por humano');
  assert.match(report.next[0].why, /oracle:snapshot: reverta/);
  await put(root, '.nano/policies/quality.yml', 'schema_version: 1.0\nrules: {}\n');
  const { snapshot } = await gate(root);
  assert.deepEqual([snapshot.changed, snapshot.removed, snapshot.added, snapshot.addedTests], [['.nano/policies/quality.yml'], [IGNORED], [], ['tests/local/novo.test.js']]);
});

test('teste novo criado depois do start (o que a issue pede) não reprova; config de teste nova reprova', async () => {
  const root = await snapshotProject();
  await startFlow(root, { issueId: ISSUE });
  await put(root, 'tests/mcp-server-info.test.js', JS_TEST);
  const created = await gate(root);
  assert.equal(created.snapshot.status, 'passed', 'escrever o teste pedido é o trabalho, não afrouxa oráculo');
  assert.deepEqual([created.snapshot.added, created.snapshot.addedTests], [[], ['tests/mcp-server-info.test.js']]);
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(report.gaps.some((item) => item.kind === 'oracle:snapshot'), false);
  await put(root, 'jest.config.js', 'module.exports = { testPathIgnorePatterns: ["tests"] };\n');
  const config = await gate(root);
  assert.equal(config.snapshot.status, 'failed', 'config de teste nova muda como os testes rodam');
  assert.deepEqual(config.snapshot.added, ['jest.config.js']);
});

test('CA-17: override humano libera o achado; o MCP recusa liberar', async () => {
  const root = await snapshotProject();
  await startFlow(root, { issueId: ISSUE });
  await weaken(root);
  await assert.rejects(() => callTool(root, 'nano_log_override', { note: 'liberar', issue: ISSUE, finding: 'oracle:snapshot' }), /decisão humana/);
  assert.equal((await gate(root)).snapshot.status, 'failed', 'a recusa do MCP não registra nada');
  await logOverride(root, 'helper revisado por humano', { issue: 'OUTRA-1', finding: 'oracle:snapshot' });
  assert.equal((await gate(root)).snapshot.status, 'failed', 'override de outra issue não libera');
  await logOverride(root, 'helper revisado por humano', { issue: ISSUE, finding: 'oracle:snapshot' });
  const { snapshot } = await gate(root);
  assert.equal(snapshot.status, 'passed');
  assert.equal(snapshot.released, 1);
});

test('CA-17: override por arquivo libera só aquele arquivo', async () => {
  const root = await snapshotProject();
  await startFlow(root, { issueId: ISSUE });
  await weaken(root);
  await put(root, 'tests/math.test.js', `${JS_TEST}test('mais', () => { assert.ok(true); });\n`);
  await logOverride(root, 'helper revisado', { issue: ISSUE, finding: `oracle:snapshot:${IGNORED}` });
  const { snapshot } = await gate(root);
  assert.equal(snapshot.status, 'failed');
  assert.deepEqual(snapshot.changed, ['tests/math.test.js']);
  assert.equal(snapshot.released, 1);
});

test('CA-17: start de novo na mesma issue não reescreve o snapshot sem override humano', async () => {
  const root = await snapshotProject();
  await startFlow(root, { issueId: ISSUE });
  await weaken(root);
  const again = await startFlow(root, { issueId: ISSUE, detail: 'full' });
  assert.equal(again.integrity.status, 'kept');
  assert.equal(again.integrity.pending, 1);
  assert.equal((await gate(root)).snapshot.status, 'failed', 'o agente não reinicia o snapshot');
  await logOverride(root, 'helper revisado', { issue: ISSUE, finding: 'oracle:snapshot' });
  const rewritten = await startFlow(root, { issueId: ISSUE, detail: 'full' });
  assert.equal(rewritten.integrity.status, 'rewritten');
  assert.equal((await gate(root)).snapshot.status, 'passed');
  await new Promise((resolve) => setTimeout(resolve, 5));
  await put(root, IGNORED, JS_TEST);
  assert.equal((await gate(root)).snapshot.status, 'failed', 'override anterior ao snapshot novo não libera mudança nova');
});

test('CA-18: sem mudança nos globs, nenhum achado', async () => {
  const root = await snapshotProject();
  await startFlow(root, { issueId: ISSUE });
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  const { snapshot } = await gate(root);
  assert.equal(snapshot.status, 'passed');
  assert.deepEqual([snapshot.changed, snapshot.removed, snapshot.added, snapshot.released], [[], [], [], 0]);
  assert.equal(snapshot.fix, undefined);
});

test('oracle:snapshot: sem issue não há gate; sem start a issue passa com motivo; issue não pronta não grava', async () => {
  const root = await snapshotProject();
  assert.deepEqual(await snapshotChecks(root, undefined), []);
  const [entry] = await snapshotChecks(root, ISSUE);
  assert.equal(entry.status, 'passed');
  assert.match(entry.message, /sem snapshot do start/);
  const blocked = await flowProject({ issue: { id: ISSUE, title: 'x', state: 'open', column: 'Backlog', acceptanceCriteria: [] } });
  const report = await startFlow(blocked, { issueId: ISSUE, detail: 'full' });
  assert.equal(report.ready, false);
  assert.equal(report.integrity, undefined);
});

test('oracle:snapshot: scripts dos comandos de teste do catálogo entram; dependências e repositórios aninhados não', async () => {
  const root = await snapshotProject();
  await put(root, '.nano/commands.yml', 'commands:\n  test:\n    command: node ./tools/run-tests.mjs --all\n  coverage:\n    composed_of:\n      - cov\n  cov:\n    command: "node tools/cov.mjs"\n  build:\n    command: node tools/build.mjs\n');
  for (const rel of ['tools/run-tests.mjs', 'tools/cov.mjs', 'tools/build.mjs', 'node_modules/x/a.test.js', 'pkg/sub/.git', 'pkg/sub/b.test.js', 'jest.config.js']) await put(root, rel, 'x\n');
  const files = Object.keys(await snapshotOracles(root));
  for (const rel of ['tools/run-tests.mjs', 'tools/cov.mjs', 'jest.config.js', '.nano/commands.yml', IGNORED]) assert.ok(files.includes(rel), `${rel} fora do snapshot`);
  for (const rel of ['tools/build.mjs', 'node_modules/x/a.test.js', 'pkg/sub/b.test.js', 'src/app.js']) assert.ok(!files.includes(rel), `${rel} não é oráculo`);
  assert.deepEqual([...commandScripts('')], []);
});

// RNF-03: < 500 ms for 2,000 test files. Under load (parallel suites, an eval
// on the same machine) the bound is relative: no more than 4x the time a bare
// read + hash of the same files takes in the same moment.
async function bareReadHash(root, files) {
  const start = performance.now();
  for (let index = 0; index < files.length; index += 200) {
    await Promise.all(files.slice(index, index + 200).map(async (rel) => createHash('sha256').update(await readFile(path.join(root, rel))).digest('hex')));
  }
  await readdir(root, { recursive: true });
  return performance.now() - start;
}

async function best(runs, measure) {
  let fastest = Infinity;
  for (let index = 0; index < runs; index += 1) fastest = Math.min(fastest, await measure());
  return fastest;
}

test('CA-18 / RNF-03: snapshot de 2 mil arquivos de teste dentro do orçamento', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-snapshot-'));
  const files = Array.from({ length: 2000 }, (_, index) => `tests/m${index % 40}/caso${index}.test.js`);
  for (let dir = 0; dir < 40; dir += 1) await mkdir(path.join(root, 'tests', `m${dir}`), { recursive: true });
  // In batches: 2,000 writes at once can exhaust file handles (EMFILE).
  for (let start = 0; start < files.length; start += 200) {
    await Promise.all(files.slice(start, start + 200).map((rel, index) => writeFile(path.join(root, rel), `${JS_TEST}// ${start + index}\n`)));
  }
  await snapshotOracles(root);
  const snapshot = await best(3, async () => {
    const start = performance.now();
    assert.equal(Object.keys(await snapshotOracles(root)).length, 2000);
    return performance.now() - start;
  });
  const bare = await best(3, () => bareReadHash(root, files));
  t.diagnostic(`snapshot ${snapshot.toFixed(0)} ms; leitura+hash crua ${bare.toFixed(0)} ms`);
  assert.ok(snapshot < 500 || snapshot < bare * 4, `snapshot ${snapshot.toFixed(0)} ms (cru ${bare.toFixed(0)} ms)`);
});
