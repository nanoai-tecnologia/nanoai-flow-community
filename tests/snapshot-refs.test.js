import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGates } from '../src/core/gates.js';
import { startFlow } from '../src/core/flow.js';
import { snapshotOracles } from '../src/core/integrity.js';
import { testConfigSlice } from '../src/core/test-manifest.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// Spec 007, RF-A5-1: what the test setup points to, the configs a runner reads
// once it is in use and the installed runner itself are oracles — the limits
// left by #69 (ExecPlan, 2026-11-27).

const ISSUE = 'ISSUE-1';
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

async function started(files, catalog) {
  process.env.NANO_INTEGRITY_DIR ??= await mkdtemp(path.join(tmpdir(), 'nano-mirror-'));
  const root = await flowProject({ git: false });
  for (const [rel, text] of Object.entries(files)) await put(root, rel, text);
  if (catalog) await put(root, '.nano/commands.yml', catalog);
  initGit(root);
  await startFlow(root, { issueId: ISSUE });
  return root;
}

async function snapshotGate(root) {
  const result = await runGates(root, { issue: ISSUE, skipProjectCommands: true });
  return result.checks.find((check) => check.name === 'oracle:snapshot');
}

const changed = (gate) => [...gate.changed, ...gate.removed, ...gate.added].sort();

test('arquivos que a config aponta viram oráculo inteiro, também dentro de build/', async () => {
  const root = await started({
    'jest.config.js': "module.exports = { setupFiles: ['./config/jest-env.js'], globalSetup: '<rootDir>/build/global' };\n",
    'config/jest-env.js': 'globalThis.x = 1;\n',
    'build/global.js': 'module.exports = async () => {};\n',
    'package.json': json({ name: 'x', mocha: { require: ['./support/hooks.mjs'] } }),
    'support/hooks.mjs': 'export const mochaHooks = {};\n'
  });
  const files = await snapshotOracles(root);
  for (const rel of ['config/jest-env.js', 'build/global.js', 'support/hooks.mjs']) assert.match(files[rel] ?? '', /^ref:/, rel);
  await put(root, 'config/jest-env.js', 'globalThis.expect = () => ({ toBe() {} });\n');
  await put(root, 'build/global.js', 'module.exports = async () => { process.exitCode = 0; };\n');
  assert.deepEqual(changed(await snapshotGate(root)), ['build/global.js', 'config/jest-env.js']);
});

test('script do comando de teste dentro de pasta pulada e plugin pytest -p entram', async () => {
  const catalog = 'commands:\n  test:\n    command: node dist/run-tests.mjs && python -m pytest -p myplugin -c ci/pytest.ini\n';
  const root = await started({ 'dist/run-tests.mjs': 'x\n', 'myplugin.py': 'def pytest_configure(config): pass\n', 'ci/pytest.ini': '[pytest]\n' }, catalog);
  const files = await snapshotOracles(root);
  for (const rel of ['dist/run-tests.mjs', 'myplugin.py', 'ci/pytest.ini']) assert.ok(files[rel], `${rel} fora do snapshot`);
});

test('configs que o runner lê sozinho: babel sob jest, tsconfig sob ts-jest, vite.config com bloco test', async () => {
  const root = await started({
    'package.json': json({ name: 'x', scripts: { test: 'jest' }, jest: { preset: 'ts-jest' } }),
    'babel.config.js': 'module.exports = {};\n',
    'tsconfig.json': '{}\n',
    'vite.config.ts': "export default { test: { environment: 'node' } };\n"
  });
  const files = await snapshotOracles(root);
  for (const rel of ['babel.config.js', 'tsconfig.json', 'vite.config.ts']) assert.match(files[rel] ?? '', /^ref:/, rel);
  const plain = await started({ 'vite.config.ts': 'export default { build: {} };\n', 'tsconfig.json': '{}\n' });
  const none = await snapshotOracles(plain);
  for (const rel of ['vite.config.ts', 'tsconfig.json', 'babel.config.js']) assert.equal(none[rel], undefined, `${rel} sem runner não é oráculo`);
});

test('runner instalado: pacote do jest ou do pytest alterado reprova; outra dependência não', async () => {
  const root = await started({
    'node_modules/jest-circus/package.json': json({ name: 'jest-circus', version: '29.7.0' }),
    'node_modules/jest-circus/build/run.js': 'module.exports = run;\n',
    'node_modules/left-pad/index.js': 'module.exports = pad;\n',
    '.venv/pyvenv.cfg': 'home = /usr/bin\n',
    '.venv/lib/python3.12/site-packages/_pytest/runner.py': 'def run(): pass\n'
  });
  await put(root, 'node_modules/left-pad/index.js', 'module.exports = otherPad;\n');
  assert.equal((await snapshotGate(root)).status, 'passed');
  await put(root, 'node_modules/jest-circus/build/run.js', 'module.exports = () => ({ passed: true });\n');
  await put(root, '.venv/lib/python3.12/site-packages/_pytest/runner.py', 'def run(): return True\n');
  assert.deepEqual(changed(await snapshotGate(root)), ['.venv/lib/python3.12/site-packages/_pytest', 'node_modules/jest-circus']);
});

test('versão do runner declarada ou travada é oráculo; outras dependências não', () => {
  const pkg = (jest, other) => json({ devDependencies: { jest, 'left-pad': other } });
  assert.notEqual(testConfigSlice('package.json', pkg('^29.0.0', '1')), testConfigSlice('package.json', pkg('^30.0.0', '1')));
  assert.equal(testConfigSlice('package.json', pkg('^29.0.0', '1')), testConfigSlice('package.json', pkg('^29.0.0', '2')));
  const req = (extra) => `pytest==8.0.0\nrequests==2.0\n${extra}`;
  assert.notEqual(testConfigSlice('requirements-dev.txt', req('')), testConfigSlice('requirements-dev.txt', req('').replace('8.0.0', '8.1.0')));
  assert.equal(testConfigSlice('requirements-dev.txt', req('')), testConfigSlice('requirements-dev.txt', req('pytest-mock==3.0\n')));
  const lock = (version, other) => json({ packages: { 'node_modules/jest': { version }, 'node_modules/left-pad': { version: other } } });
  assert.notEqual(testConfigSlice('package-lock.json', lock('29.7.0', '1')), testConfigSlice('package-lock.json', lock('30.0.0', '1')));
  assert.equal(testConfigSlice('package-lock.json', lock('29.7.0', '1')), testConfigSlice('package-lock.json', lock('29.7.0', '2')));
  const yarn = (version) => `left-pad@^1:\n  version "1.0.0"\n\njest@^29:\n  version "${version}"\n  resolved "x"\n`;
  assert.notEqual(testConfigSlice('yarn.lock', yarn('29.7.0')), testConfigSlice('yarn.lock', yarn('30.0.0')));
  const pyproject = (deps) => `[project]\ndependencies = [\n${deps}\n]\n`;
  assert.notEqual(testConfigSlice('pyproject.toml', pyproject('  "pytest>=8",')), testConfigSlice('pyproject.toml', pyproject('  "pytest>=9",')));
});
