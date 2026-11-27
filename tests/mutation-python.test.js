import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mutantsFor, applyMutant, MUTABLE } from '../src/core/mutation.js';
import { JS } from '../src/core/mutation-js.js';
import { PYTHON as PY, pythonCommand } from '../src/core/mutation-python.js';
import { verdictOf } from '../src/core/mutation-exec.js';
import { runMutation, mutationSettings } from '../src/core/mutation-run.js';
import { taskDiff } from '../src/core/diff.js';
import { initGit } from './flow-fixture.js';

// Spec 007, B2 for Python: the same operators as JS/TS, restricted to the diff.
// The operator tests need no Python. The end-to-end runs use a real one (a
// fixture runner script, no pytest): skipped with a reason when there is none,
// failed instead when NANO_REQUIRE_PYTHON=1.

const seen = (mutants) => mutants.map((item) => `${item.line}:${item.operator}:${item.original}->${item.replacement}`);
const PYTHON = pythonCommand();
const NEEDS_PYTHON = { skip: PYTHON || process.env.NANO_REQUIRE_PYTHON === '1' ? false : 'python 3 ausente: o teste de ponta a ponta precisa de um interpretador' };

test('CA-B2-1 (Python): operadores espelham JS só nas linhas mudadas e em ordem estável', () => {
  const text = 'def f(a, b):\n    if a == b and ok:\n        return True\n    elif a >= b: return a - b\n    return None\nx = -1 + y\nfrom m import z\n';
  assert.deepEqual(seen(mutantsFor('src/f.py', text, new Set([2, 3, 4, 5, 6, 7]))), [
    '2:negate-condition:a == b and ok->not (a == b and ok)', '2:comparison:==->!=', '2:logical:and->or',
    '3:boolean:True->False', '3:return-value:True->None',
    '4:negate-condition:a >= b->not (a >= b)', '4:comparison:>=-><', '4:return-value:a - b->None', '4:arithmetic:-->+',
    '6:arithmetic:+->-'
  ]);
  assert.equal(mutantsFor('src/f.py', text, new Set([1])).length, 0, 'linha não mudada não gera mutante');
  const negated = mutantsFor('src/f.py', text, new Set([2]))[0];
  assert.equal(applyMutant(text, negated).split('\n')[1], '    if not (a == b and ok):');
});

test('CA-B2-1 (Python): string, comentário, docstring e operadores compostos ficam intactos', () => {
  const text = 'def g(*args, **kw) -> int:\n    """a > b and c"""\n    s = "x < y"  # p + q\n    n = a ** 2 // 3\n    n += 1\n    return f(-n, *args)\n    return {\n';
  assert.deepEqual(seen(mutantsFor('src/g.py', text, new Set([1, 2, 3, 4, 5, 6, 7]))), ['6:return-value:f(-n, *args)->None']);
  assert.deepEqual(seen(mutantsFor('src/h.py', 'return -x if a or b else y\n', new Set([1]))), ['1:return-value:-x if a or b else y->None', '1:logical:or->and']);
  assert.equal(MUTABLE.test('src/app.py'), true);
  assert.equal(MUTABLE.test('src/app.rb'), false);
  assert.deepEqual(mutationSettings(null).tiers, ['complex'], 'mesmo padrão de faixa do JS');
});

test('CA-B2-1: o sinal é lido no código mascarado (comentário antes do sinal não vira operando)', () => {
  const py = 'f(a,  # note\n  *rest)\ny = (b  # c\n  - 1)\nmatch v:\n    case -1: pass\nz = f"{a + b}"\n';
  assert.deepEqual(seen(mutantsFor('src/m.py', py, new Set([2, 4, 6, 7]))), ['4:arithmetic:-->+']);
  const js = "f(a, /* c */ -b);\nconst s = 'a' + b;\n";
  assert.deepEqual(seen(mutantsFor('src/m.js', js, new Set([1, 2]))), ['2:arithmetic:+->-']);
});

test('CA-B2-2: só falha de teste mata; mutante que não compila, timeout e erro ficam fora do placar', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-compile-'));
  await writeFile(path.join(dir, 'bad.js'), 'const x = ;\n');
  await writeFile(path.join(dir, 'ok.js'), 'const x = 1;\n');
  const runs = (line) => { try { execSync(line, { stdio: 'ignore' }); return true; } catch { return false; } };
  assert.deepEqual([runs(JS.compile(path.join(dir, 'ok.js'))), runs(JS.compile(path.join(dir, 'bad.js'))), JS.compile('a.ts')], [true, false, null]);
  assert.equal(verdictOf({ ok: false, timedOut: true, code: null, stdout: '', stderr: '' }, 'a.py'), 'timeout');
  assert.equal(verdictOf({ ok: false, timedOut: false, code: 1, stdout: '', stderr: 'ModuleNotFoundError: x' }, 'a.py'), 'error');
  assert.equal(verdictOf({ ok: false, timedOut: false, code: null, stdout: '', stderr: '' }, 'a.js'), 'error', 'spawn que falha');
  assert.equal(verdictOf({ ok: false, timedOut: false, code: 1, stdout: 'AssertionError', stderr: '' }, 'a.py'), 'killed');
  if (!PYTHON) return;
  await writeFile(path.join(dir, 'bad.py'), 'def f(:\n');
  await writeFile(path.join(dir, 'ok.py'), 'x = 1\n');
  assert.deepEqual([runs(PY.compile(path.join(dir, 'ok.py'))), runs(PY.compile(path.join(dir, 'bad.py')))], [true, false]);
});

const RUNNER = "import runpy, sys\nsys.path.insert(0, '.')\nfor f in sys.argv[1:]:\n    runpy.run_path(f)\n";
const BASE = 'def maior(a, b):\n    return a > b\n';
const CHANGED = `${BASE}\ndef dobro(x):\n    return x * 2\n`;
const WEAK = 'from src.calc import maior, dobro\nassert maior(2, 1) is True\ndobro(1)\n';
const STRONG = `${WEAK}assert dobro(3) == 6\n`;

async function put(root, rel, text) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}

// Git project whose diff changes src/calc.py (uncommitted) and adds its test.
async function pythonProject(testBody, changed = CHANGED) {
  assert.ok(PYTHON, 'NANO_REQUIRE_PYTHON=1 e nenhum python 3 encontrado');
  const root = await mkdtemp(path.join(tmpdir(), 'nano-mutation-py-'));
  const catalog = `commands:\n  test:\n    command: ${PYTHON} run_tests.py\n    affected_command: ${PYTHON} run_tests.py {tests}\n    safe: true\n    timeout_seconds: 60\n`;
  const files = { '.nano/project.yml': 'name: x\n', '.nano/commands.yml': catalog, '.nano/policies/quality.yml': 'schema_version: 1.0\nrules:\n', 'run_tests.py': RUNNER, 'src/calc.py': BASE, '.gitignore': '.nano/cache/\n.nano/state/\n__pycache__/\n' };
  for (const [rel, text] of Object.entries(files)) await put(root, rel, text);
  initGit(root);
  await put(root, 'src/calc.py', changed);
  await put(root, 'tests/test_calc.py', testBody);
  return root;
}

test('CA-B2-2 (Python): teste fraco deixa sobrevivente, teste forte mata todos, árvore intacta', NEEDS_PYTHON, async () => {
  const weak = await pythonProject(WEAK);
  const report = await runMutation(weak, await taskDiff(weak));
  assert.equal(report.status, 'survived');
  assert.deepEqual(report.survived.map((item) => `${item.file}:${item.line}:${item.operator}`).sort(), ['src/calc.py:5:arithmetic', 'src/calc.py:5:return-value']);
  assert.equal(await readFile(path.join(weak, 'src/calc.py'), 'utf8'), CHANGED, 'nenhum mutante no disco do projeto');
  const strong = await pythonProject(STRONG);
  const passed = await runMutation(strong, await taskDiff(strong));
  assert.equal(passed.status, 'passed');
  assert.equal(passed.killed, passed.mutants);
});

test('CA-B2-2 (Python): import que quebra com o mutante é erro, não morte', NEEDS_PYTHON, async () => {
  const root = await pythonProject('from src.calc import maior\nassert maior(2, 1)\n', `${BASE}\nFAST = False\nif FAST:\n    import fastmath_missing\n`);
  const report = await runMutation(root, await taskDiff(root));
  assert.deepEqual([report.status, report.killed, report.tested, report.error], ['inconclusive', 0, 0, 2]);
});
