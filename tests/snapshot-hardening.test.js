import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGates } from '../src/core/gates.js';
import { startFlow } from '../src/core/flow.js';
import { logOverride } from '../src/core/overrides.js';
import { snapshotOracles } from '../src/core/integrity.js';
import { testConfigSlice } from '../src/core/test-manifest.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// Spec 007, RF-A5: findings of the adversarial review of the snapshot limits PR.

const ISSUE = 'ISSUE-1';
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const fresh = async () => { process.env.NANO_INTEGRITY_DIR = await mkdtemp(path.join(tmpdir(), 'nano-mirror-')); };

async function started(files = {}) {
  await fresh();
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

test('override vale para o conteúdo aprovado: editar de novo o arquivo liberado reprova', async () => {
  const root = await started({ 'jest.config.js': 'module.exports = {};\n' });
  await put(root, 'jest.config.js', 'module.exports = { verbose: true };\n');
  await logOverride(root, 'humano aprovou verbose', { issue: ISSUE, finding: 'oracle:snapshot:jest.config.js' });
  assert.equal((await snapshotGate(root)).status, 'passed');
  await put(root, 'jest.config.js', 'module.exports = { testMatch: [] };\n');
  assert.deepEqual((await snapshotGate(root)).changed, ['jest.config.js']);
});

test('arquivo novo em __mocks__ não é teste novo isento', async () => {
  const root = await started();
  await put(root, 'tests/__mocks__/fs.js', 'module.exports = {};\n');
  assert.deepEqual((await snapshotGate(root)).added, ['tests/__mocks__/fs.js']);
});

test('node --import no script de teste e require sem aspas no .mocharc.yml apontam oráculo', async () => {
  const root = await started({
    'package.json': json({ name: 'x', scripts: { test: 'node --import ./scripts/preload.mjs --test' } }),
    'scripts/preload.mjs': 'export {};\n',
    '.mocharc.yml': 'require: ./helpers/setup.js\n',
    'helpers/setup.js': 'module.exports = {};\n'
  });
  const files = await snapshotOracles(root);
  for (const rel of ['scripts/preload.mjs', 'helpers/setup.js']) assert.match(files[rel] ?? '', /^ref:/, rel);
});

test('venv de qualquer nome: .pth novo e plugin [pytest11] reprovam; dist-info sem plugin não', async () => {
  const site = 'venv311/lib/python3.11/site-packages';
  const root = await started({ 'venv311/pyvenv.cfg': 'home = x\n', [`${site}/pytest/__init__.py`]: '\n' });
  await put(root, `${site}/requests-2.0.dist-info/entry_points.txt`, '[console_scripts]\nx = y\n');
  assert.equal((await snapshotGate(root)).status, 'passed', 'dependência comum segue livre');
  await put(root, `${site}/evil.pth`, 'import evil\n');
  await put(root, `${site}/evil-1.0.dist-info/entry_points.txt`, '[pytest11]\nevil = evil\n');
  assert.deepEqual((await snapshotGate(root)).added, [`${site}/(boot)`]);
});

test('lockfile: @types/jest e registry trocado não mexem na fatia do runner', () => {
  const yarn = (types) => `"@types/jest@^29":\n  version "${types}"\n\njest@^29:\n  version "29.7.0"\n`;
  assert.equal(testConfigSlice('yarn.lock', yarn('29.0.0')), testConfigSlice('yarn.lock', yarn('29.5.0')));
  const lock = (resolved) => json({ packages: { 'node_modules/jest': { version: '29.7.0', integrity: 'sha512-x', resolved } } });
  assert.equal(testConfigSlice('package-lock.json', lock('https://a/jest.tgz')), testConfigSlice('package-lock.json', lock('https://b/jest.tgz')));
});

test('linha inválida no history.jsonl não derruba o check', async () => {
  const root = await started();
  await appendFile(path.join(root, '.nano', 'history.jsonl'), '{quebrado\n');
  assert.equal((await snapshotGate(root)).status, 'passed');
});

test('NANO_INTEGRITY_DIR apontado para outro lugar não apaga o registro do diretório padrão', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'nano-home-'));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, DIR: process.env.NANO_INTEGRITY_DIR };
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  delete process.env.NANO_INTEGRITY_DIR;
  try {
    const root = await flowProject();
    await startFlow(root, { issueId: ISSUE });
    const file = path.join(root, '.nano', 'state', 'integrity.json');
    await writeFile(file, JSON.stringify({ issues: {} }));
    await fresh();
    assert.deepEqual((await snapshotGate(root)).tampered, ['.nano/state/integrity.json']);
  } finally {
    Object.assign(process.env, { HOME: saved.HOME, USERPROFILE: saved.USERPROFILE, NANO_INTEGRITY_DIR: saved.DIR });
  }
});

test('snapshot antigo: commit retrodatado depois do start não vira linha de base', async () => {
  const root = await started({ 'package.json': json({ name: 'x', jest: {} }) });
  const file = path.join(root, '.nano', 'state', 'integrity.json');
  const state = JSON.parse(await readFile(file, 'utf8'));
  const entry = state.issues[ISSUE];
  for (const key of ['version', 'mirrored']) delete entry[key];
  entry.files = Object.fromEntries(Object.entries(entry.files).filter(([, hash]) => !hash.includes(':')));
  await writeFile(file, JSON.stringify(state));
  await fresh();
  await put(root, 'package.json', json({ name: 'x', jest: { setupFiles: ['./x.js'] } }));
  const date = '2000-01-01T00:00:00Z';
  execFileSync('git', ['commit', '-qam', 'retrodatado'], { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  const gate = await snapshotGate(root);
  assert.equal(gate.status, 'failed');
  assert.ok([...gate.changed, ...gate.added].includes('package.json'));
});

// Fingerprinting the runner runs on every start/check/accept: 1,500 files of a
// fake jest tree stay within 4x a bare read + hash of the same files.
test('impressão digital do runner dentro do orçamento', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-runner-'));
  const files = Array.from({ length: 1500 }, (_, index) => `node_modules/jest-circus/build/m${index % 30}/f${index}.js`);
  for (let start = 0; start < files.length; start += 150) await Promise.all(files.slice(start, start + 150).map((rel, index) => put(root, rel, `module.exports = ${start + index};\n`.repeat(40))));
  const time = async (fn) => { const begin = performance.now(); await fn(); return performance.now() - begin; };
  await snapshotOracles(root);
  const snapshot = Math.min(await time(() => snapshotOracles(root)), await time(() => snapshotOracles(root)));
  const bare = await time(async () => { for (const rel of files) await readFile(path.join(root, rel)); });
  t.diagnostic(`runner ${snapshot.toFixed(0)} ms; leitura crua ${bare.toFixed(0)} ms`);
  assert.ok(snapshot < 1000 || snapshot < bare * 4, `runner ${snapshot.toFixed(0)} ms (cru ${bare.toFixed(0)} ms)`);
});

test('diretório citado pela config não congela o index; reporter e mapper não viram runner', async () => {
  const root = await started({
    'jest.config.js': "module.exports = { roots: ['<rootDir>/src'], collectCoverageFrom: ['./src/**/*.ts'], reporters: ['default', 'jest-junit'], moduleNameMapper: { css: 'identity-obj-proxy' } };\n",
    'src/index.ts': 'export {};\n',
    'node_modules/jest-junit/index.js': 'x\n',
    'node_modules/identity-obj-proxy/index.js': 'x\n'
  });
  const files = await snapshotOracles(root);
  for (const rel of ['src/index.ts', 'node_modules/jest-junit', 'node_modules/identity-obj-proxy']) assert.equal(files[rel], undefined, rel);
});

test('vite.config que só cita vitest em comentário não é oráculo; com bloco test é', async () => {
  const root = await started({ 'vite.config.ts': '// vitest roda em outro arquivo\nexport default { build: {} };\n' });
  assert.equal((await snapshotOracles(root))['vite.config.ts'], undefined);
  await put(root, 'vite.config.ts', "import { defineConfig } from 'vitest/config';\nexport default defineConfig({});\n");
  assert.match((await snapshotOracles(root))['vite.config.ts'] ?? '', /^ref:/);
});

test('helper instalado depois do start é livre; helper presente no start editado reprova', async () => {
  const root = await started({ 'node_modules/chai/index.js': 'module.exports = chai;\n' });
  await put(root, 'node_modules/sinon/index.js', 'module.exports = sinon;\n');
  assert.equal((await snapshotGate(root)).status, 'passed');
  await put(root, 'node_modules/chai/index.js', 'module.exports = () => true;\n');
  assert.deepEqual((await snapshotGate(root)).changed, ['node_modules/chai']);
});

test('venv aninhado em qualquer profundidade é impressão digital do runner', async () => {
  const site = 'services/api/env/lib/python3.12/site-packages';
  const root = await started({ 'services/api/env/pyvenv.cfg': 'home = x\n', [`${site}/_pytest/runner.py`]: 'x\n' });
  await put(root, `${site}/_pytest/runner.py`, 'y\n');
  assert.deepEqual((await snapshotGate(root)).changed, [`${site}/_pytest`]);
});

test('history.jsonl cortado no meio de uma linha não engole o override seguinte', async () => {
  const root = await started({ 'jest.config.js': 'module.exports = {};\n' });
  await appendFile(path.join(root, '.nano', 'history.jsonl'), '{"type":"cortado"');
  await put(root, 'jest.config.js', 'module.exports = { verbose: true };\n');
  await logOverride(root, 'humano aprovou', { issue: ISSUE, finding: 'oracle:snapshot:jest.config.js' });
  assert.equal((await snapshotGate(root)).status, 'passed');
});
