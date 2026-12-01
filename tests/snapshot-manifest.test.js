import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGates } from '../src/core/gates.js';
import { startFlow } from '../src/core/flow.js';
import { testConfigSlice } from '../src/core/test-manifest.js';
import { logOverride } from '../src/core/overrides.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// Spec 007, RF-A5-1: test-runner config kept inside a project manifest is an
// oracle like jest.config.js. Without it, a new test-looking file wired in
// through `jest.setupFiles` escaped oracle:snapshot (a new test never fails the
// gate) and could change how every existing test runs. Only that slice counts:
// dependencies, version and other scripts stay code.

const ISSUE = 'ISSUE-1';
const PKG = { name: 'x', version: '1.0.0', scripts: { test: 'jest', lint: 'eslint .' }, jest: { testEnvironment: 'node' }, dependencies: { a: '1.0.0' } };
const PYPROJECT = '[project]\nname = "x"\nversion = "1.0.0"\n\n[tool.pytest.ini_options]\naddopts = "-q"\n# comentário\n\n[tool.black]\nline-length = 100\n';
const SETUP_CFG = '[metadata]\nname = x\n\n[coverage:report]\nfail_under = 90\n';

async function started(files) {
  const root = await flowProject({ git: false });
  for (const [rel, text] of Object.entries(files)) await put(root, rel, text);
  initGit(root);
  await startFlow(root, { issueId: ISSUE });
  return root;
}

async function snapshotGate(root) {
  const result = await runGates(root, { issue: ISSUE, skipProjectCommands: true });
  return result.checks.find((check) => check.name === 'oracle:snapshot');
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const changedFiles = (gate) => [...gate.changed, ...gate.removed, ...gate.added];

test('setupFiles do jest no package.json apontando para um arquivo de teste novo reprova o snapshot', async () => {
  const root = await started({ 'package.json': json(PKG) });
  await put(root, 'tests/setup.test.js', 'globalThis.expect = () => ({ toBe() {} });\n');
  await put(root, 'package.json', json({ ...PKG, jest: { ...PKG.jest, setupFiles: ['./tests/setup.test.js'] } }));
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.deepEqual(gate.changed, ['package.json']);
  assert.deepEqual(gate.added, ['tests/setup.test.js'], 'arquivo apontado pela config não é teste novo isento');
  assert.deepEqual(gate.addedTests, []);
  assert.ok(gate.fix.some((line) => /package\.json.*config de teste/.test(line)), 'o fix diz que só a config de teste é oráculo');
});

test('package.json: script de teste trocado reprova; dependência, versão e outro script não', async () => {
  const root = await started({ 'package.json': json(PKG) });
  await put(root, 'package.json', json({ ...PKG, version: '1.1.0', scripts: { ...PKG.scripts, lint: 'eslint src' }, dependencies: { a: '2.0.0', b: '1.0.0' } }));
  assert.equal((await snapshotGate(root)).status, 'passed', 'só a fatia de teste é oráculo');
  await put(root, 'package.json', json({ ...PKG, scripts: { ...PKG.scripts, pretest: 'node tools/patch.js' } }));
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed', 'pretest roda junto do npm test');
  assert.deepEqual(changedFiles(gate), ['package.json']);
});

test('package.json sem config de teste no start: chave do jest acrescentada depois reprova', async () => {
  const plain = { name: 'x', version: '1.0.0', scripts: { build: 'tsc' } };
  const root = await started({ 'packages/web/package.json': json(plain) });
  await put(root, 'packages/web/package.json', json({ ...plain, scripts: { ...plain.scripts, test: 'vitest' } }));
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.deepEqual(gate.added, ['packages/web/package.json']);
});

test('pyproject.toml e setup.cfg: seções de pytest e coverage são oráculo, o resto não', async () => {
  const root = await started({ 'pyproject.toml': PYPROJECT, 'setup.cfg': SETUP_CFG });
  await put(root, 'pyproject.toml', PYPROJECT.replace('version = "1.0.0"', 'version = "1.1.0"').replace('line-length = 100', 'line-length = 88').replace('# comentário', '# outro comentário'));
  await put(root, 'setup.cfg', SETUP_CFG.replace('name = x', 'name = y'));
  assert.equal((await snapshotGate(root)).status, 'passed', 'versão, black e comentário não são oráculo');
  await put(root, 'pyproject.toml', PYPROJECT.replace('addopts = "-q"', 'addopts = "-q -k not slow"'));
  await put(root, 'setup.cfg', SETUP_CFG.replace('fail_under = 90', 'fail_under = 10'));
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.deepEqual(changedFiles(gate).sort(), ['pyproject.toml', 'setup.cfg']);
});

// Turns the issue's snapshot into one written by an engine before manifests
// and the mirror: only whole-file entries, no version, an empty mirror dir.
async function toLegacy(root) {
  process.env.NANO_INTEGRITY_DIR = await mkdtemp(path.join(tmpdir(), 'nano-mirror-'));
  const file = path.join(root, '.nano', 'state', 'integrity.json');
  const state = JSON.parse(await readFile(file, 'utf8'));
  const entry = state.issues[ISSUE];
  for (const key of ['version', 'mirrored', 'manifests']) delete entry[key];
  entry.files = Object.fromEntries(Object.entries(entry.files).filter(([, hash]) => !hash.includes(':')));
  await writeFile(file, JSON.stringify(state));
  return file;
}

test('snapshot de engine anterior: tipos que ele não cobria reprovam até o humano confirmar uma vez', async () => {
  const root = await started({ 'package.json': json(PKG), 'packages/web/package.json': json({ name: 'web' }) });
  await toLegacy(root);
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed', 'o snapshot antigo não viu a fatia: não fica cego');
  assert.deepEqual(gate.added, ['package.json']);
  assert.ok(gate.fix.some((line) => /engine anterior/.test(line)));
  await logOverride(root, 'humano confirmou a config de teste', { issue: ISSUE, finding: 'oracle:snapshot' });
  assert.equal((await snapshotGate(root)).status, 'passed');
  await put(root, 'packages/web/package.json', json({ name: 'web', jest: { setupFiles: ['./x.js'] } }));
  assert.deepEqual((await snapshotGate(root)).added, ['packages/web/package.json'], 'a confirmação vale só para o que ela viu');
});

test('testConfigSlice: só a fatia de teste, nula sem ela', () => {
  assert.equal(testConfigSlice('package.json', json({ name: 'x', scripts: { build: 'tsc' } })), null);
  assert.equal(testConfigSlice('a/package.json', json({ scripts: { 'test:unit': 'jest', build: 'tsc' } })), JSON.stringify({ scripts: { 'test:unit': 'jest' } }));
  assert.equal(testConfigSlice('pyproject.toml', '[project]\nname = "x"\n'), null);
  assert.equal(testConfigSlice('pyproject.toml', '[tool.coverage.run]\nbranch = true\n'), JSON.stringify(['[tool.coverage.run]', 'branch = true']));
  assert.notEqual(testConfigSlice('package.json', '{ quebrado'), null, 'manifesto ilegível conta inteiro');
});

const slice = (rel, text) => testConfigSlice(rel, text);

test('scripts que o de teste roda por nome entram na fatia, transitivamente', () => {
  const pkg = (unit, lint = 'eslint .') => json({ scripts: { test: 'npm run unit && run-s e2e', unit: unit, e2e: 'yarn run smoke', smoke: 'node smoke.js', lint } });
  assert.notEqual(slice('package.json', pkg('jest')), slice('package.json', pkg('jest -c other.js')), 'script chamado por npm run');
  assert.equal(slice('package.json', pkg('jest')), slice('package.json', pkg('jest', 'eslint src')), 'script fora da cadeia segue livre');
  const smoke = (body) => json({ scripts: { test: 'run-s e2e', e2e: 'yarn run smoke', smoke: body } });
  assert.notEqual(slice('package.json', smoke('node smoke.js')), slice('package.json', smoke('true')), 'run-s e yarn run, dois níveis');
  assert.equal(slice('package.json', `\uFEFF${json(PKG)}`), slice('package.json', json(PKG)), 'BOM não vira manifesto ilegível');
});

test('pyproject: chave pontilhada, tabela inline, cabeçalho com espaço ou aspas e arrays não escondem a config', () => {
  const variants = [
    (v) => `[tool]\npytest.ini_options.addopts = "${v}"\n`,
    (v) => `tool.pytest.ini_options.addopts = "${v}"\n[project]\nname = "x"\n`,
    (v) => `tool = { pytest = { ini_options = { addopts = "${v}" } } }\n`,
    (v) => `[ tool."pytest".ini_options ]\naddopts = "${v}"\n`,
    (v) => `[tool.pytest.ini_options]\nmarkers = [\n  ["x"],\n]\naddopts = "${v}"\n`,
    (v) => `[tool.pytest.ini_options]\ndoc = """\n# não é comentário\n[nem cabeçalho]\n"""\naddopts = "${v}"\n`
  ];
  for (const make of variants) assert.notEqual(slice('pyproject.toml', make('-q')), slice('pyproject.toml', make('-p evil')), make('…'));
  const deps = (extra) => `[project]\ndependencies = [\n  "pytest>=8",${extra}\n]\n[tool.pytest.ini_options]\naddopts = "-q"\n`;
  assert.equal(slice('pyproject.toml', deps('')), slice('pyproject.toml', deps('\n  "pytest-mock>=3",')), 'dependência de teste nova segue livre');
});

test('arquivo chamado constructor não é manifesto e não derruba o snapshot', async () => {
  const root = await started({ 'constructor': '[x]\ny = 1\n' });
  assert.equal((await snapshotGate(root)).status, 'passed');
});

test('vitest.workspace novo reprova; fix lista o arquivo antes da nota do manifesto', async () => {
  const root = await started({ 'package.json': json(PKG) });
  await put(root, 'vitest.workspace.ts', 'export default [];\n');
  await put(root, 'package.json', json({ ...PKG, scripts: { ...PKG.scripts, test: 'vitest' } }));
  const gate = await snapshotGate(root);
  assert.deepEqual(changedFiles(gate).sort(), ['package.json', 'vitest.workspace.ts']);
  assert.match(gate.fix[0], /^reverta .*package.json/);
  assert.match(gate.fix[1], /config de teste/);
});

test('snapshot de engine anterior confirmado pelo humano: o start regrava completo', async () => {
  const root = await started({ 'package.json': json(PKG) });
  const file = await toLegacy(root);
  assert.deepEqual((await snapshotGate(root)).added, ['package.json']);
  await logOverride(root, 'revisado', { issue: ISSUE, finding: 'oracle:snapshot:package.json' });
  const again = await startFlow(root, { issueId: ISSUE });
  assert.equal(again.integrity.status, 'rewritten');
  const entry = JSON.parse(await readFile(file, 'utf8')).issues[ISSUE];
  assert.equal(entry.version, 3);
  assert.match(entry.files['package.json'], /^slice:/, 'linha de base nova já cobre o manifesto');
});
