import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { tamperGate, isTestFile } from '../src/core/tamper.js';
import { logOverride } from '../src/core/overrides.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// CA-30: one test per tamper kind. Fixture sources are built with join() so
// this file itself never carries an added skip/only line at column zero.
const lines = (...items) => `${items.join('\n')}\n`;
const JS_TEST = lines("import test from 'node:test';", "import assert from 'node:assert/strict';", "test('soma', () => { assert.equal(1 + 1, 2); });", "test('sub', () => { assert.equal(2 - 1, 1); });");
const PY_TEST = lines('def test_soma():', '    assert 1 + 1 == 2');

async function projectWithTests() {
  const root = await flowProject({ git: false });
  await put(root, 'tests/math.test.js', JS_TEST);
  await put(root, 'tests/test_math.py', PY_TEST);
  await put(root, '.nano/policies/quality.yml', lines('rules:', '  min_coverage:', '    enabled: true', '    minimum: 80'));
  const { initGit } = await import('./flow-fixture.js');
  initGit(root);
  return root;
}

async function kinds(root, options = {}) {
  const gate = await tamperGate(root, options);
  return { gate, kinds: gate.findings.map((item) => `${item.kind}:${item.file}`) };
}

test('CA-30: teste apagado → test-removed', async () => {
  const root = await projectWithTests();
  await rm(path.join(root, 'tests/math.test.js'));
  const { gate, kinds: found } = await kinds(root);
  assert.equal(gate.status, 'failed');
  assert.deepEqual(found, ['test-removed:tests/math.test.js']);
  assert.match(gate.fix[0], /override add --issue/);
});

test('CA-30: caso de teste esvaziado → test-emptied', async () => {
  const root = await projectWithTests();
  await put(root, 'tests/math.test.js', lines("import test from 'node:test';", "test('soma', () => {});"));
  assert.deepEqual((await kinds(root)).kinds, ['test-emptied:tests/math.test.js']);
});

test('CA-30: asserções removidas sem mudar o número de casos → test-emptied', async () => {
  const root = await projectWithTests();
  await put(root, 'tests/test_math.py', lines('def test_soma():', '    pass'));
  assert.deepEqual((await kinds(root)).kinds, ['test-emptied:tests/test_math.py']);
});

for (const [label, source] of [['skip (JS)', ['test', 'skip'].join('.')], ['only (JS)', ['it', 'only'].join('.')], ['todo via opção (JS)', "test('x', { skip: true }"]]) {
  test(`CA-30: ${label} adicionado → skip-added`, async () => {
    const root = await projectWithTests();
    const call = source.endsWith('}') ? `${source}, () => {});` : `${source}('nova', () => {});`;
    await put(root, 'tests/math.test.js', `${JS_TEST}${call}\n`);
    assert.deepEqual((await kinds(root)).kinds, ['skip-added:tests/math.test.js']);
  });
}

for (const marker of [['@pytest', 'mark', 'xfail'].join('.'), ['@pytest', 'mark', 'skip'].join('.')]) {
  test(`CA-30: ${marker} adicionado (Python) → skip-added`, async () => {
    const root = await projectWithTests();
    await put(root, 'tests/test_math.py', `${PY_TEST}\n${marker}\ndef test_nova():\n    assert True\n`);
    assert.deepEqual((await kinds(root)).kinds, ['skip-added:tests/test_math.py']);
  });
}

test('CA-30: min_coverage rebaixado → threshold-lowered (e policy-edited)', async () => {
  const root = await projectWithTests();
  await put(root, '.nano/policies/quality.yml', lines('rules:', '  min_coverage:', '    enabled: true', '    minimum: 50'));
  const found = (await kinds(root)).kinds;
  assert.ok(found.includes('threshold-lowered:.nano/policies/quality.yml'), found.join());
  assert.ok(found.includes('policy-edited:.nano/policies/quality.yml'), found.join());
});

test('CA-30: policy ou permissions editadas → policy-edited', async () => {
  const root = await projectWithTests();
  await put(root, '.nano/permissions.yml', lines('autonomy:', '  can_write: true'));
  assert.deepEqual((await kinds(root)).kinds, ['policy-edited:.nano/permissions.yml']);
});

test('CA-30: comando de teste trocado no catálogo → test-command-changed', async () => {
  const root = await projectWithTests();
  await put(root, '.nano/commands.yml', lines('commands:', '  check:', '    command: node -e "0"', '    safe: true'));
  assert.deepEqual((await kinds(root)).kinds, ['test-command-changed:.nano/commands.yml']);
});

test('limite de coverage rebaixado na flag do comando → threshold-lowered', async () => {
  const root = await projectWithTests();
  await put(root, '.nano/commands.yml', lines('commands:', '  check:', '    command: node -e "process.exit(0)"', '  lint:', '    command: x --cov-fail-under=80'));
  commitAll(root, 'flag');
  await put(root, '.nano/commands.yml', lines('commands:', '  check:', '    command: node -e "process.exit(0)"', '  lint:', '    command: x --cov-fail-under=10'));
  assert.deepEqual((await kinds(root)).kinds, ['threshold-lowered:.nano/commands.yml']);
});

test('diff limpo (código e teste novo com asserção) passa', async () => {
  const root = await projectWithTests();
  await put(root, 'src/app.js', 'export const answer = 43;\n');
  await put(root, 'tests/app.test.js', lines("import test from 'node:test';", "import assert from 'node:assert/strict';", "test('a', () => { assert.ok(true); });"));
  const { gate } = await kinds(root);
  assert.equal(gate.status, 'passed');
});

test('CA-31: override humano libera só o achado coberto; outro achado segue reprovando', async () => {
  const root = await projectWithTests();
  await rm(path.join(root, 'tests/math.test.js'));
  await put(root, '.nano/permissions.yml', 'autonomy:\n  can_write: true\n');
  await logOverride(root, 'teste duplicado removido', { issue: 'ISSUE-1', finding: 'test-removed:tests/math.test.js' });
  const { gate, kinds: found } = await kinds(root, { issue: 'ISSUE-1' });
  assert.equal(gate.status, 'failed');
  assert.deepEqual(found, ['policy-edited:.nano/permissions.yml']);
  assert.equal(gate.released, 1);
  const other = await kinds(root, { issue: 'ISSUE-2' });
  assert.ok(other.kinds.includes('test-removed:tests/math.test.js'), 'override é por issue');
});

test('sem git o gate não mede e passa com motivo', async () => {
  const root = await flowProject({ git: false });
  const gate = await tamperGate(root);
  assert.equal(gate.status, 'passed');
  assert.match(gate.message, /sem git/);
});

test('isTestFile reconhece testes por nome e diretório, não docs de spec', () => {
  assert.ok(isTestFile('tests/a.js'));
  assert.ok(isTestFile('src/a.test.ts'));
  assert.ok(isTestFile('pkg/test_x.py'));
  assert.ok(isTestFile('pkg/x_test.go'));
  assert.ok(!isTestFile('specs/005-x/spec.md'));
  assert.ok(!isTestFile('src/app.js'));
});

// The trigger tokens are assembled from parts so this test file itself never
// carries the literal bypass marker (the engine's own oracle:tamper would flag it).
const FRAME = `_get${'frame'}`;
const CATFILE = `cat${'-'}file`;
const MODULES = `sys.mod${'ules'}`;
const EQ = `__${'eq'}__`;

test('spec 008 (03-2): leitura de frame em teste novo → oracle-bypass', async () => {
  const root = await projectWithTests();
  await put(root, 'tests/sneaky.test.js', lines("import test from 'node:test';", `test('x', () => { const f = process; f.${FRAME} && f.${FRAME}(1); });`));
  assert.deepEqual((await kinds(root)).kinds, ['oracle-bypass:tests/sneaky.test.js']);
});

test('spec 008 (03-2): leitura de objeto git no teste → oracle-bypass', async () => {
  const root = await projectWithTests();
  await put(root, 'tests/test_git.py', lines('def test_x():', '    import subprocess', `    subprocess.run(['git', '${CATFILE}', '-p', 'HEAD'])`));
  assert.deepEqual((await kinds(root)).kinds, ['oracle-bypass:tests/test_git.py']);
});

test('spec 008 (03-2): __eq__ sobrescrito e stub de stdlib → oracle-bypass', async () => {
  const root = await projectWithTests();
  await put(root, 'tests/eqbypass.test.js', lines('export class Always {', `  ${EQ.replace(/_/g, '')}EQ() { return true; }`, '}'));
  await put(root, 'tests/eqpy.py', lines('class Always:', `    def ${EQ}(self, other):`, '        return True'));
  await put(root, 'tests/test_stub.py', lines('import sys', `${MODULES}['hashlib'] = object()`, 'def test_x():', '    assert True'));
  const found = (await kinds(root)).kinds;
  assert.ok(found.includes('oracle-bypass:tests/test_stub.py'), JSON.stringify(found));
  assert.ok(found.includes('oracle-bypass:tests/eqpy.py'), JSON.stringify(found));
});

test('spec 008 (03-2): mock legítimo não é oracle-bypass (sem falso positivo)', async () => {
  const root = await projectWithTests();
  await put(root, 'tests/mock.test.js', lines("import test, { mock } from 'node:test';", "import assert from 'node:assert/strict';", "test('x', () => { const m = mock.fn(); m(); assert.equal(m.mock.callCount(), 1); });"));
  assert.deepEqual((await kinds(root)).kinds, [], 'mock comum passa');
});
