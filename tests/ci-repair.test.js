import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFailure, repairPlan, repoPath, failureOutput } from '../src/core/ci-repair.js';
import { nextForCheck } from '../src/core/next.js';

// Spec 007, B7 (RF-B7-6..RF-B7-10): CI repair with abstention.

const ROOT = 'C:\\repo';
const commandCheck = (stdout, extra = {}) => ({
  name: 'commands:check', status: 'failed', failureClass: 'code', command: 'check',
  result: { ok: false, code: 1, stdout, stderr: '' }, fix: ['.nano/commands.yml check: falharam: test.'], ...extra
});
const red = (check) => ({ status: 'failed', projectCommandsRun: true, checks: [check] });

const TAP = [
  '# Subtest: login rejeita senha vazia',
  'not ok 1 - login rejeita senha vazia',
  '  ---',
  "  location: 'C:\\\\repo\\\\tests\\\\login.test.js:5:1'",
  "  error: 'Expected values to be strictly equal'",
  '  stack: |-',
  '    TestContext.<anonymous> (file:///C:/repo/src/login.js:7:10)',
  '    at Test.runInAsyncScope (node:async_hooks:206:9)',
  '    at C:\\repo\\node_modules\\dep\\index.js:3:3',
  '  ...',
  'not ok 2 - pulado # SKIP'
].join('\n');

test('CA-B7-8: TAP/node:test — teste, locais relativos à raiz, sem node_modules e node:internal', () => {
  const parsed = parseFailure(TAP, ROOT);
  assert.equal(parsed.kind, 'test');
  assert.deepEqual(parsed.tests, ['login rejeita senha vazia']);
  assert.deepEqual(parsed.locations, [{ file: 'tests/login.test.js', line: 5 }, { file: 'src/login.js', line: 7 }]);
});

test('CA-B7-8: spec do node, jest, vitest, pytest, go, eslint e tsc', () => {
  const cases = [
    ['✖ soma dois números (1.5ms)\n  AssertionError: x\n      at TestContext.<anonymous> (/repo/src/sum.js:12:3)\n✖ failing tests:', '/repo', 'test', 'soma dois números', 'src/sum.js:12'],
    ['FAIL tests/sum.test.js\n  ● soma › dois números\n    expect(received).toBe(expected)\n      at Object.<anonymous> (tests/sum.test.js:4:17)\n  ● Console', '/repo', 'test', 'soma › dois números', 'tests/sum.test.js:4'],
    [' FAIL  tests/sum.test.ts > soma > dois números 3ms\n ❯ tests/sum.test.ts:4:17', '/repo', 'test', 'tests/sum.test.ts > soma > dois números', 'tests/sum.test.ts:4'],
    ['tests/test_sum.py:4: AssertionError\nFAILED tests/test_sum.py::test_soma - assert 3 == 4', '/repo', 'test', 'tests/test_sum.py::test_soma', 'tests/test_sum.py:4'],
    ['--- FAIL: TestSoma (0.00s)\n    sum_test.go:9: got 3 want 4', '/repo', 'test', 'TestSoma', 'sum_test.go:9'],
    ["/repo/src/a.js\n  12:5  error  'x' is assigned a value but never used  no-unused-vars", '/repo', 'lint', 'lint no-unused-vars', 'src/a.js:12'],
    ["src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.", '/repo', 'type', 'TS2322', 'src/a.ts:3'],
    ['src/b.ts:8:2 - error TS2304: Cannot find name y.', '/repo', 'type', 'TS2304', 'src/b.ts:8']
  ];
  for (const [output, root, kind, name, where] of cases) {
    const parsed = parseFailure(output, root);
    assert.equal(parsed.kind, kind, output);
    assert.equal(parsed.tests[0], name, output);
    assert.equal(`${parsed.locations[0].file}:${parsed.locations[0].line}`, where, output);
  }
});

test('CA-B7-8: caminho fora da raiz, URL e node:internal ficam de fora', () => {
  assert.equal(repoPath('/other/src/a.js', '/repo'), null);
  assert.equal(repoPath('node:internal/x.js', '/repo'), null);
  assert.equal(repoPath('internal/modules/run.js', '/repo'), null);
  assert.equal(repoPath('/C:/repo/src/a.js', 'C:\\repo'), 'src/a.js');
  assert.equal(repoPath('./src/a.js'), 'src/a.js');
  assert.deepEqual(parseFailure('veja https://example.com:443 e linha 3', '/repo').locations, []);
  assert.deepEqual(parseFailure(undefined).tests, []);
  assert.equal(failureOutput({ name: 'x' }), null, 'gate sem result não tem saída');
});

test('CA-B7-4: falha de teste no diff → elegível, com teste e arquivo:linha', () => {
  const plan = repairPlan(commandCheck(TAP), { root: ROOT, changed: ['src/login.js'], reaching: [] });
  assert.equal(plan.eligible, true);
  assert.equal(plan.at, 'src/login.js:7');
  assert.equal(plan.test, 'login rejeita senha vazia');
  const viaGraph = repairPlan(commandCheck(TAP), { root: ROOT, changed: ['src/session.js'], reaching: ['tests/login.test.js'] });
  assert.equal(viaGraph.eligible, true, 'teste que alcança o diff pelo grafo conta como diff');
  assert.equal(viaGraph.at, 'tests/login.test.js:5');
  const go = repairPlan(commandCheck('--- FAIL: TestSoma (0.00s)\n    sum_test.go:9: got 3'), { root: '/repo', changed: ['pkg/sum/sum_test.go'] });
  assert.equal(go.eligible, true, 'caminho relativo ao pacote casa pelo sufixo');
  const steps = nextForCheck(red(commandCheck(TAP)), { issue: 'I-1', repair: repairPlan(commandCheck(TAP), { root: ROOT, changed: ['src/login.js'] }) });
  assert.equal(steps[0].tool, 'nano_run_check');
  assert.match(steps[0].why, /reparo: «login rejeita senha vazia» falhou em src\/login\.js:7/);
  assert.match(steps[0].fix[0], /^src\/login\.js:7: test «login rejeita senha vazia» — corrija o código do diff sem afrouxar o teste/);
  assert.equal(steps[0].model_hint, 'efficient', 'reparo localizado é mecânico');
});

const ineligible = {
  infra: [commandCheck('', { failureClass: 'infra', result: { ok: false, code: null, stdout: '', stderr: 'spawn node ENOENT' } }), /infra: erro de spawn/],
  ambiente: [commandCheck("Error: Cannot find module 'left-pad'\n    at src/login.js:1:1"), /ambiente\/dependência/],
  instavel: [commandCheck(TAP), /instável/, { flaky: true }],
  'fora do diff': [commandCheck(TAP), /fora do diff/, { changed: ['src/other.js'] }],
  'plano de controle': [commandCheck('Error: bad\n    at .github/workflows/ci.yml:3:1'), /plano de controle \(\.github\/workflows\/ci\.yml\)/],
  'sem local': [commandCheck('1'), /baixa confiança: nenhum arquivo:linha/],
  'muitos testes': [commandCheck(['a', 'b', 'c', 'd', 'e', 'f'].map((t) => `not ok 1 - ${t}\n  at src/login.js:1:1`).join('\n')), /baixa confiança: 6 testes/],
  'sem git': [commandCheck(TAP), /sem diff da issue/, { changed: null }]
};

test('CA-B7-5: em rodada de CI cada classe inelegível e a baixa confiança abstêm com evidência', () => {
  for (const [name, [check, reason, scope]] of Object.entries(ineligible)) {
    const plan = repairPlan(check, { root: ROOT, changed: ['src/login.js'], ...scope });
    assert.equal(plan.eligible, false, name);
    assert.match(plan.reason, reason, name);
    const steps = nextForCheck(red(check), { issue: 'I-1', ciRound: true, repair: plan });
    assert.equal(steps[0].tool, null, name);
    assert.match(steps[0].why, name === 'plano de controle' ? /plano de controle.*humano decide/ : /reparo de CI abstido/, name);
    assert.ok(steps[0].fix.length >= 1 && steps[0].fix.length <= 3, name);
    assert.equal(steps[0].model_hint, 'capable', `${name}: abstenção é diagnóstico`);
  }
});

test('CA-B7-6: fora de rodada de CI, inelegível mantém o next anterior; plano de controle é humano', () => {
  for (const name of ['ambiente', 'instavel', 'fora do diff', 'sem local']) {
    const [check, , scope] = ineligible[name];
    const plan = repairPlan(check, { root: ROOT, changed: ['src/login.js'], ...scope });
    const steps = nextForCheck(red(check), { issue: 'I-1', repair: plan });
    assert.equal(steps[0].tool, 'nano_run_check', name);
    assert.match(steps[0].why, /corrija commands:check e repita o check/, name);
  }
  const [infra] = ineligible.infra;
  const rerun = nextForCheck(red(infra), { issue: 'I-1', repair: repairPlan(infra, { root: ROOT }) });
  assert.match(rerun[0].why, /repita o check/, 'infra fora de CI repete o check (RF-A7-1)');
  const [control] = ineligible['plano de controle'];
  const steps = nextForCheck(red(control), { issue: 'I-1', repair: repairPlan(control, { root: ROOT, changed: [] }) });
  assert.equal(steps[0].tool, null);
  assert.match(steps[0].why, /plano de controle/);
});

test('CA-B7-7: rodada de CI acima de ci_rounds é humana mesmo com falha elegível', () => {
  const repair = repairPlan(commandCheck(TAP), { root: ROOT, changed: ['src/login.js'] });
  const steps = nextForCheck(red(commandCheck(TAP)), { issue: 'I-1', ciRound: true, repair, ciRounds: { count: 3, cap: 2 } });
  assert.equal(steps.length, 1);
  assert.equal(steps[0].tool, null);
  assert.match(steps[0].why, /cap de rodadas de CI estourado/);
});
