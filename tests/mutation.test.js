import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { codeMask, mutantsFor, selectMutants, applyMutant } from '../src/core/mutation.js';
import { runMutation, mutationOfTree, mutationSettings, changedLines, makeWorkspace, dropWorkspace } from '../src/core/mutation-run.js';
import { mutationGaps, mutationStep, SURVIVOR, TREE_MOVED } from '../src/core/mutation-gate.js';
import { taskDiff } from '../src/core/diff.js';
import { treeState } from '../src/core/tree-state.js';
import { acceptFlow } from '../src/core/flow.js';
import { traceInput, readyIssue, initGit } from './flow-fixture.js';

// Spec 007, B2: diff-restricted mutation in accept (CA-B2-1..CA-B2-5).

const CATALOG = 'commands:\n  check:\n    command: node -e "process.exit(0)"\n    safe: true\n  test:\n    command: node run-tests.mjs\n    affected_command: node run-tests.mjs {tests}\n    safe: true\n    timeout_seconds: 60\n';
const RUNNER = "import path from 'node:path';\nimport { pathToFileURL } from 'node:url';\nfor (const file of process.argv.slice(2)) await import(pathToFileURL(path.resolve(file)).href);\n";
const BASE_CALC = 'export function maior(a, b) {\n  return a > b;\n}\n';
const CHANGED_CALC = `${BASE_CALC}export function dobro(x) {\n  return x * 2;\n}\n`;
const WEAK = "import { maior, dobro } from '../src/calc.js';\nif (maior(2, 1) !== true) throw new Error('maior');\ndobro(1);\n";
const STRONG = "import { maior, dobro } from '../src/calc.js';\nif (maior(2, 1) !== true) throw new Error('maior');\nif (dobro(3) !== 6) throw new Error('dobro');\n";

async function put(root, rel, text) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}

// Mutation runs on complex only by default; this opts standard in (tiers).
const STANDARD_TOO = '  mutation:\n    tiers:\n      - standard\n      - complex\n';

// Git project whose issue diff changes src/calc.js (uncommitted) and adds the test.
async function mutationProject({ testBody = WEAK, quality = '', labels = ['feat'], catalog = CATALOG } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-mutation-'));
  const files = {
    '.nano/project.yml': 'name: x\n', '.nano/commands.yml': catalog, 'run-tests.mjs': RUNNER, 'src/calc.js': BASE_CALC,
    '.nano/policies/quality.yml': `schema_version: 1.0\nrules:\n${quality}`, '.gitignore': '.nano/receipts/\n.nano/state/\n.nano/cache/\nTRACE.*\nACCEPTANCE.*\nSTART.*\n',
    '.nano/trace-input.json': JSON.stringify(traceInput(readyIssue({ labels })))
  };
  for (const [rel, text] of Object.entries(files)) await put(root, rel, text);
  initGit(root);
  await put(root, 'src/calc.js', CHANGED_CALC);
  await put(root, 'tests/calc.test.js', testBody);
  return root;
}

const diffOf = (root) => taskDiff(root);

test('CA-B2-1: máscara de código ignora string, comentário, template e regex', () => {
  const text = "const a = 'x > y'; // b < c\nconst r = /a+b/g; const t = `${n > 1}`; /* d * e */ const z = p * q;\n";
  const mask = codeMask(text);
  const code = [...text].filter((_, index) => mask[index]).join('');
  for (const hidden of ['x > y', 'b < c', 'a+b', 'n > 1', 'd * e']) assert.equal(code.includes(hidden), false, hidden);
  assert.ok(code.includes('p * q'));
  const mutants = mutantsFor('src/a.js', text, new Set([1, 2]));
  assert.deepEqual(mutants.map((item) => `${item.line}:${item.original}->${item.replacement}`), ['2:*->/']);
});

test('CA-B2-1: operadores gerados só nas linhas mudadas, em ordem estável', () => {
  const text = "export function f(a, b) {\n  if (a === b && ok) return true;\n  return a - b;\n}\nconst x = -1 + y;\nimport { z } from './z.js';\n";
  const mutants = mutantsFor('src/f.js', text, new Set([2, 3, 5, 6]));
  const seen = mutants.map((item) => `${item.line}:${item.operator}:${item.original}->${item.replacement}`);
  assert.deepEqual(seen, [
    '2:negate-condition:a === b && ok->!(a === b && ok)', '2:comparison:===->!==', '2:logical:&&->||',
    '2:boolean:true->false', '2:return-value:true->undefined',
    '3:return-value:a - b->undefined', '3:arithmetic:-->+',
    '5:arithmetic:+->-'
  ]);
  assert.equal(mutantsFor('src/f.js', text, new Set([1, 4])).length, 0, 'linha não mudada não gera mutante');
  assert.equal(applyMutant(text, mutants[1]).split('\n')[1], '  if (a !== b && ok) return true;');
  assert.deepEqual(mutantsFor('src/g.js', 'function g() {\n  return {\n    a: 1 };\n}\n', new Set([2])), [], 'return de várias linhas fica de fora');
});

test('CA-B2-4: seleção em rodízio por linha respeita o máximo', () => {
  const text = 'const a = b > c && d;\nconst e = f + g;\nconst h = i * j;\n';
  const all = mutantsFor('src/x.js', text, new Set([1, 2, 3]));
  assert.equal(all.length, 4);
  assert.deepEqual(selectMutants(all, 3).map((item) => `${item.line}:${item.operator}`), ['1:comparison', '2:arithmetic', '3:arithmetic']);
  assert.deepEqual(selectMutants(all, 10).map((item) => item.line), [1, 2, 3, 1]);
  assert.deepEqual(mutationSettings({ rules: { mutation: { max_mutants: 5, budget_seconds: 30 } } }), { enabled: true, tiers: ['complex'], maxMutants: 5, maxTests: 8, budgetSeconds: 30 });
  assert.deepEqual(mutationSettings(null), { enabled: true, tiers: ['complex'], maxMutants: 20, maxTests: 8, budgetSeconds: 120 });
  assert.deepEqual(mutationSettings({ rules: { mutation: { tiers: ['standard', 'complex'] } } }).tiers, ['standard', 'complex']);
});

test('CA-B2-2: teste fraco deixa sobrevivente com arquivo:linha e operador; aviso medium na faixa standard (opt-in em tiers)', async () => {
  const root = await mutationProject({ quality: STANDARD_TOO });
  assert.deepEqual([...await changedLines(root, 'HEAD', 'src/calc.js')], [4, 5, 6]);
  const report = await acceptFlow(root, { issue: 'ISSUE-1', write: false });
  assert.equal(report.mutation.status, 'survived');
  assert.equal(report.mutation.partial, false);
  const lines = report.mutation.survived.map((item) => `${item.file}:${item.line}:${item.operator}`);
  assert.deepEqual(lines.sort(), ['src/calc.js:5:arithmetic', 'src/calc.js:5:return-value']);
  const gap = report.gaps.find((item) => item.kind === SURVIVOR);
  assert.equal(gap.severity, 'medium');
  assert.match(gap.fix[0], /src\/calc\.js:5/);
  assert.equal(report.status, 'passed', 'na faixa standard é aviso');
});

test('CA-B2-2: na faixa complex o sobrevivente bloqueia; teste forte mata todos', async () => {
  const complex = await acceptFlow(await mutationProject({ labels: ['feat', 'tier:complex'] }), { issue: 'ISSUE-1', write: false });
  assert.equal(complex.gaps.find((item) => item.kind === SURVIVOR).severity, 'blocker');
  assert.equal(complex.status, 'failed');
  const strong = await acceptFlow(await mutationProject({ testBody: STRONG, labels: ['feat', 'tier:complex'] }), { issue: 'ISSUE-1', write: false });
  assert.equal(strong.mutation.status, 'passed');
  assert.equal(strong.mutation.killed, strong.mutation.mutants);
  assert.equal(strong.gaps.some((item) => item.kind === SURVIVOR), false);
});

test('CA-B2-3: a árvore do usuário fica intacta e a cópia temporária some', async () => {
  const root = await mutationProject();
  const before = (await treeState(root)).stateId;
  const report = await mutationOfTree(root, await diffOf(root));
  assert.equal(report.treeIntact, true);
  assert.equal((await treeState(root)).stateId, before);
  assert.equal(await readFile(path.join(root, 'src/calc.js'), 'utf8'), CHANGED_CALC, 'nenhum mutante no disco do projeto');
  await mkdir(path.join(root, 'node_modules/dep'), { recursive: true });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.nano/state/\n');
  await writeFile(path.join(root, 'node_modules/dep/index.js'), 'export default 1;\n');
  const space = await makeWorkspace(root);
  assert.equal(await readFile(path.join(space.dir, 'node_modules/dep/index.js'), 'utf8'), 'export default 1;\n', 'dependência entra por link');
  assert.ok((await readdir(space.dir)).includes('.git'), 'a cópia é um repositório git próprio');
  await dropWorkspace(space);
  assert.deepEqual(await readdir(path.join(root, 'node_modules/dep')), ['index.js'], 'apagar a cópia não apaga a dependência real');
  const moved = mutationGaps('ISSUE-1', 'standard', { survived: [], treeIntact: false });
  assert.equal(moved[0].kind, TREE_MOVED);
});

test('CA-B2-4: limite de mutantes e orçamento estourado geram relatório parcial', async () => {
  const limited = await runMutation(await mutationProject({ quality: '  mutation:\n    max_mutants: 1\n' }), null).catch(() => null);
  assert.equal(limited.status, 'skipped', 'sem diff a mutação diz por quê');
  const root = await mutationProject({ quality: '  mutation:\n    max_mutants: 1\n' });
  assert.equal((await runMutation(root, await diffOf(root))).mutants, 1);
  const tight = await mutationProject({ quality: '  mutation:\n    budget_seconds: 0.001\n' });
  const partial = await runMutation(tight, await diffOf(tight));
  assert.equal(partial.partial, true);
  assert.equal(partial.tested, 0);
});

test('CA-B2-4: arquivo sem teste que o alcance sai como sobrevivente sem teste', async () => {
  const root = await mutationProject({ testBody: STRONG });
  await put(root, 'src/solta.js', 'export const soma = (a, b) => a + b;\n');
  const report = await runMutation(root, await diffOf(root));
  const loose = report.survived.find((item) => item.file === 'src/solta.js');
  assert.equal(loose.tests, 0);
  const flaky = await mutationProject({ testBody: "import { existsSync, writeFileSync } from 'node:fs';\nimport '../src/calc.js';\nif (existsSync('ran.txt')) throw new Error('instável');\nwriteFileSync('ran.txt', '1');\n" });
  const unstable = await runMutation(flaky, await diffOf(flaky));
  assert.deepEqual([unstable.status, unstable.killed, unstable.unstable], ['inconclusive', 0, 2], 'teste que passa uma vez e depois falha não mata mutante');
  assert.match(mutationGaps('ISSUE-1', 'standard', report)[0].fix.join('\n'), /nenhum teste alcança/);
});

test('CA-B2-5: desligado, sem affected_command, faixa trivial e baseline vermelho pulam com motivo', async () => {
  const off = await mutationProject({ quality: '  mutation:\n    enabled: false\n' });
  assert.match((await runMutation(off, await diffOf(off))).reason, /enabled: false/);
  const plain = await mutationProject({ catalog: CATALOG.replace('    affected_command: node run-tests.mjs {tests}\n', '') });
  assert.match((await runMutation(plain, await diffOf(plain))).reason, /affected_command/);
  const broken = await mutationProject({ testBody: "import '../src/calc.js';\nthrow new Error('sempre');\n" });
  assert.match((await runMutation(broken, await diffOf(broken))).reason, /baseline vermelho/);
  const trivial = await acceptFlow(await mutationProject({ labels: ['feat', 'tier:trivial'] }), { issue: 'ISSUE-1', write: false });
  assert.equal(trivial.mutation, undefined, 'faixa trivial não roda mutação');
  const issue = { id: 'ISSUE-1' };
  assert.equal(await mutationStep(off, issue, 'standard', null, { issue: 'ISSUE-1', measureIssue: 'ISSUE-1', runTests: false }, []), null);
  assert.equal(await mutationStep(off, issue, 'standard', null, { issue: 'ISSUE-1', measureIssue: 'ISSUE-1' }, [{ severity: 'blocker' }]), null);
});

test('CA-B2-2: sobrevivente dos testes mais específicos é confirmado com todos; sem confirmação só avisa', async () => {
  const root = await mutationProject({ quality: '  mutation:\n    max_tests: 1\n' });
  await put(root, 'tests/z-forte.test.js', STRONG);
  const report = await runMutation(root, await diffOf(root));
  assert.equal(report.status, 'passed', 'o teste forte, fora do primeiro corte, mata na confirmação');
  assert.equal(report.killed, report.mutants);
  const unconfirmed = { survived: [{ file: 'src/calc.js', line: 5, operator: 'arithmetic', original: '*', replacement: '/', tests: 1, unconfirmed: true }] };
  const gap = mutationGaps('ISSUE-1', 'complex', unconfirmed)[0];
  assert.equal(gap.severity, 'medium', 'não confirmado nunca bloqueia');
  assert.match(gap.fix[0], /mais específicos/);
});
