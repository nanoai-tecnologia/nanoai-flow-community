import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGraph, graphFile, testsReaching } from '../src/core/graph.js';
import { graphQuery, renderGraph } from '../src/core/graph-query.js';
import { affectedPlan } from '../src/core/affected.js';
import { rawSymbols, extractSymbols, SYMBOL_MARKS } from '../src/core/analyzers/symbols.js';
import { decode } from '../src/core/analyzers/symbol-common.js';
import { parseHunks, touchedFunctions } from '../src/core/symbol-affected.js';
import { callTool, servedToolList } from '../src/core/mcp.js';

// Spec 007 C4: symbol graph (wave-c/C4-grafo-simbolos.md). Synthetic projects;
// fixture names do not collide with engine files, so the path literals below
// add no edge from this test to the engine code.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function tree(files) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-symbols-'));
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), content);
  }
  return dir;
}

function git(dir, ...args) {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8' });
}

const ALPHA = 'export function run() {\n  return helper();\n}\nfunction helper() {\n  return 1;\n}\nexport function other() {\n  return run();\n}\nexport const VALUE = 2;\n';
const PROJECT = {
  'lib/alpha.js': ALPHA,
  'lib/facade.js': "export { run as start } from './alpha.js';\nexport * from './alpha.js';\n",
  'app/use-alias.js': "import { run as go } from '../lib/alpha.js';\nexport function main() {\n  return go(); // go() again in a comment\n}\n",
  'app/use-ns.js': "import * as alpha from '../lib/alpha.js';\nexport const x = () => alpha.run();\n",
  'app/use-facade.js': "import { start } from '../lib/facade.js';\nexport const y = () => start();\n",
  'app/use-other.js': "import { other } from '../lib/alpha.js';\nexport const z = () => other();\n",
  'app/use-value.js': "import { VALUE } from '../lib/alpha.js';\nexport const v = VALUE;\n",
  'tests/alias.test.js': "import '../app/use-alias.js';\n",
  'tests/ns.test.js': "import '../app/use-ns.js';\n",
  'tests/facade.test.js': "import '../app/use-facade.js';\n",
  'tests/other.test.js': "import '../app/use-other.js';\n",
  'tests/value.test.js': "import '../app/use-value.js';\n"
};
const LAZY = { 'app/lazy.js': "export const lazy = () => import('../lib/alpha.js');\n", 'tests/lazy.test.js': "import '../app/lazy.js';\n" };

test('CA-C4-1: JS/TS extrai símbolos com faixa, imports por nome, re-exports e referências fora de comentário, string e regex', () => {
  const source = [
    "import { alpha as a, beta } from './alpha.js';", "import * as ns from './ns.js';", "import def from './def.js';",
    "const { gamma: g } = require('./gamma.js');", "export { delta as d } from './delta.js';", "export * from './star.js';",
    '// a() in a comment', "const s = 'a()' + `text ${a(1)} a()`;", 'const re = /a\\(/g;',
    'export function run(x) {', '  return a(x) + beta() + ns.one() + g;', '}',
    'export const arrow = async (y) => {', '  return def(y);', '};', 'class Hidden {}', 'export default Hidden;', 'export { arrow as flecha };'
  ].join('\n');
  const raw = rawSymbols('x.ts', source);
  assert.deepEqual(raw.s.map(([name, kind, line, end, names]) => [name, kind, line, end, names]), [
    ['s', 'const', 8, 8, []], ['re', 'const', 9, 9, []], ['run', 'function', 10, 12, ['run']],
    ['arrow', 'function', 13, 15, ['arrow', 'flecha']], ['Hidden', 'class', 16, 16, ['default']]
  ]);
  const record = decode(extractSymbols('x.ts', source));
  const uses = Object.fromEntries(record.bindings.map((item) => [item.local, [item.spec, item.imported, item.lines]]));
  assert.deepEqual(uses, { a: ['./alpha.js', 'alpha', [8, 11]], beta: ['./alpha.js', 'beta', [11]], 'ns.one': ['./ns.js', 'one', [11]], def: ['./def.js', 'default', [14]], g: ['./gamma.js', 'gamma', [11]] });
  assert.deepEqual(record.reexports, [{ spec: './delta.js', imported: 'delta', exported: 'd' }, { spec: './star.js', imported: '*', exported: '*' }]);
  assert.deepEqual(record.exports.map((item) => item.name), ['run', 'arrow', 'Hidden']);
  assert.equal(record.unsure.length, 0);
});

test('CA-C4-2: Python extrai símbolos, imports e referências; Go também; arquivo sem análise responde com fallback', async () => {
  const py = 'from .util import helper as h, other\nimport pkg.mod as m\nfrom . import vizinho\n\ndef publica(a):\n    return h(a) + m.f()\n\nclass Coisa:\n    def x(self):\n        return vizinho.g()  # h() no comentário\n\n_priv = 1\n';
  const raw = rawSymbols('app/x.py', py);
  assert.deepEqual(raw.s.map(([name, kind, line, end, names]) => [name, kind, line, end, names]), [['publica', 'function', 5, 6, ['publica']], ['Coisa', 'class', 8, 10, ['Coisa']], ['_priv', 'const', 12, 12, []]]);
  const uses = Object.fromEntries(decode(extractSymbols('app/x.py', py)).bindings.map((item) => [item.local, [item.spec, item.imported, item.lines]]));
  assert.deepEqual(uses.h, ['py:.util', 'helper', [6]]);
  assert.deepEqual(uses['m.f'], ['py:pkg.mod', 'f', [6]]);
  assert.deepEqual(uses['vizinho.g'], ['py:.vizinho', 'g', [10]]);
  const dir = await tree({ 'pkg/util.py': 'def helper():\n    return 1\n', 'pkg/main.py': 'from .util import helper\n\ndef run():\n    return helper()\n', 'cmd/main.go': 'package main\nfunc Run() {}\n' });
  const callers = (await graphQuery(dir, { query: 'callers', target: 'pkg/util.py#helper' })).graph;
  assert.deepEqual(callers.callers, [{ file: 'pkg/main.py', lines: [4] }]);
  const go = (await graphQuery(dir, { query: 'symbols', target: 'cmd/main.go' })).graph;
  assert.deepEqual([go.supported, go.precision, go.symbols.map((item) => item.name), go.fallback], [true, 'lexical', ['Run'], undefined]);
  const other = (await graphQuery(dir, { query: 'symbols', target: 'notes.rb' })).graph;
  assert.deepEqual([other.supported, other.precision, other.fallback.reasons, other.fallback.files], [false, 'lexical', ['outside-graph'], ['notes.rb']]);
});

test('CA-C4-3: import dinâmico, require com expressão, namespace que escapa e export * as viram incerteza', async () => {
  const source = "import * as all from './alpha.js';\nconst name = './x.js';\nrequire(name);\nexport * as bag from './bag.js';\nuse(all);\nconst later = () => import('./alpha.js');\neval('1');\n";
  assert.deepEqual(decode(extractSymbols('a.js', source)).unsure.map((item) => item.reason).sort(), ['dynamic-import-literal', 'eval', 'namespace-escape', 'namespace-reexport', 'require-expression']);
  const dir = await tree({ ...PROJECT, ...LAZY });
  const callers = (await graphQuery(dir, { query: 'callers', target: 'lib/alpha.js#run' })).graph;
  assert.equal(callers.precision, 'lexical');
  assert.deepEqual(callers.fallback.reasons, ['dynamic-import-literal', 'wildcard-reexport']);
  assert.deepEqual(callers.fallback.files, ['app/lazy.js', 'lib/facade.js']);
  const cjs = await tree({ 'lib/legacy.js': 'function run() {\n  return 1;\n}\nmodule.exports = { run };\n', 'lib/frozen.js': 'function run() {\n  return 1;\n}\nmodule.exports = Object.freeze({ run });\n', 'app/old.js': "const { run } = require('../lib/legacy.js');\nrun();\n", 'app/cold.js': "const { run } = require('../lib/frozen.js');\nrun();\n" });
  const legacy = (await graphQuery(cjs, { query: 'callers', target: 'lib/legacy.js#run' })).graph;
  assert.deepEqual([legacy.callers, legacy.fallback?.reasons ?? []], [[{ file: 'app/old.js', lines: [2] }], []]);
  const frozen = (await graphQuery(cjs, { query: 'callers', target: 'lib/frozen.js#run' })).graph;
  assert.deepEqual([frozen.callers, frozen.fallback.reasons], [[{ file: 'app/cold.js', lines: [2] }], ['commonjs-exports']]);
  const missing = (await graphQuery(dir, { query: 'callers', target: 'lib/alpha.js#nada' })).graph;
  assert.deepEqual([missing.found, missing.fallback.reasons], [false, ['symbol-not-found']]);
  assert.ok(missing.fallback.files.includes('app/use-value.js'));
});

test('CA-C4-4: grafo de símbolos é incremental, relê grafo antigo sem marca e mantém version 1', async () => {
  const dir = await tree(PROJECT);
  assert.equal((await loadGraph(dir)).reread, Object.keys(PROJECT).length);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await writeFile(path.join(dir, 'app/use-value.js'), "import { VALUE, run } from '../lib/alpha.js';\nexport const v = VALUE + run();\n");
  const graph = await loadGraph(dir);
  assert.equal(graph.reread, 1);
  assert.deepEqual(decode(graph.nodes['app/use-value.js'].sym).bindings.map((item) => [item.imported, item.lines]), [['VALUE', [2]], ['run', [2]]]);
  const stored = JSON.parse(await readFile(graphFile(dir), 'utf8'));
  assert.deepEqual([stored.version, stored.symbols], [1, SYMBOL_MARKS]);
  const { symbols: _mark, ...legacy } = stored;
  await writeFile(graphFile(dir), JSON.stringify(legacy));
  assert.equal((await loadGraph(dir)).reread, Object.keys(PROJECT).length);
  assert.equal(extractSymbols('a.rb', 'x = 1'), undefined);
});

test('CA-C4-5: callers acha alias, membro de namespace e cadeia de re-export; separa internal e reexports', async () => {
  const dir = await tree(PROJECT);
  const result = (await graphQuery(dir, { query: 'callers', target: 'lib/alpha.js#run' })).graph;
  assert.deepEqual(result.callers, [{ file: 'app/use-alias.js', lines: [3] }, { file: 'app/use-facade.js', lines: [2] }, { file: 'app/use-ns.js', lines: [2] }]);
  assert.deepEqual([result.internal, result.reexports, result.found, result.omitted], [[8], ['lib/facade.js'], true, 0]);
  assert.match(renderGraph({ graph: result }), /app\/use-alias\.js: 3/);
  const symbols = (await graphQuery(dir, { query: 'symbols', target: 'lib/alpha.js' })).graph;
  assert.deepEqual(symbols.symbols.map((item) => [item.name, item.line, item.end, item.exported]), [['run', 1, 3, ['run']], ['helper', 4, 6, []], ['other', 7, 9, ['other']], ['VALUE', 10, 10, ['VALUE']]]);
  assert.deepEqual((await graphQuery(dir, { query: 'symbols', target: 'app/use-alias.js' })).graph.imports, [{ from: 'lib/alpha.js', names: ['run'] }]);
  await assert.rejects(graphQuery(dir, { query: 'callers', target: 'lib/alpha.js' }), /arquivo#símbolo/);
});

test('CA-C4-6: impact arquivo#símbolo é subconjunto menor que o impact do arquivo e inclui testes do fallback', async () => {
  const dir = await tree({ ...PROJECT, ...LAZY });
  const file = (await graphQuery(dir, { query: 'impact', target: 'lib/alpha.js' })).graph;
  const symbol = (await graphQuery(dir, { query: 'impact', target: 'lib/alpha.js#run' })).graph;
  assert.deepEqual(symbol.symbols, ['run', 'other']);
  assert.deepEqual(symbol.tests, ['tests/alias.test.js', 'tests/facade.test.js', 'tests/lazy.test.js', 'tests/ns.test.js', 'tests/other.test.js']);
  assert.ok(symbol.tests.every((test) => file.tests.includes(test)) && symbol.tests.length < file.tests.length);
  assert.equal(symbol.fileTests, file.tests.length);
  const value = (await graphQuery(dir, { query: 'impact', target: 'lib/alpha.js#VALUE' })).graph;
  assert.deepEqual(value.tests, ['tests/lazy.test.js', 'tests/value.test.js']);
  assert.match(renderGraph({ graph: value }), /2 de 6 do arquivo/);
});

async function symbolRepo(extra = {}, enabled = true) {
  const dir = await tree({ ...PROJECT, ...extra, ...(enabled ? { '.nano/project.yml': 'name: x\ngraph:\n  symbol_affected: true\n' } : {}) });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

const edit = (dir, from, to) => writeFile(path.join(dir, 'lib/alpha.js'), ALPHA.replace(from, to));

test('CA-C4-7: --affected por símbolo é opt-in, estreita só corpo de função e cai para o arquivo na dúvida', async () => {
  const off = await symbolRepo({}, false);
  await edit(off, '  return 1;', '  return 3;');
  const plain = await affectedPlan(off, { base: 'HEAD' });
  assert.equal(plain.symbol, undefined);
  assert.deepEqual(plain.tests, testsReaching(plain.graph, ['lib/alpha.js']));
  const on = await symbolRepo();
  await edit(on, '  return 1;', '  return 3;');
  const narrowed = await affectedPlan(on, { base: 'HEAD' });
  assert.deepEqual(narrowed.tests, ['tests/alias.test.js', 'tests/facade.test.js', 'tests/ns.test.js', 'tests/other.test.js']);
  assert.deepEqual(narrowed.symbol, { narrowed: [{ file: 'lib/alpha.js', functions: ['helper'] }], fallback: [] });
  const lazy = await symbolRepo(LAZY);
  await edit(lazy, '  return 1;', '  return 3;');
  const unsure = await affectedPlan(lazy, { base: 'HEAD' });
  assert.match(unsure.symbol.fallback[0].reason, /dependente incerto \(dynamic-import-literal/);
  assert.deepEqual(unsure.tests, testsReaching(unsure.graph, ['lib/alpha.js']));
  const boot = await symbolRepo({ 'lib/alpha.js': `${ALPHA}run();\n` });
  await writeFile(path.join(boot, 'lib/alpha.js'), `${ALPHA.replace('  return 1;', '  return 3;')}run();\n`);
  assert.match((await affectedPlan(boot, { base: 'HEAD' })).symbol.fallback[0].reason, /código de topo/);
});

test('CA-C4-7: assinatura, valor e declaração renomeada não estreitam; hunks com inserção pura', () => {
  const touched = (from, to) => {
    const after = ALPHA.replace(from, to);
    const line = ALPHA.split('\n').findIndex((text) => text === from) + 1;
    return touchedFunctions('lib/alpha.js', ALPHA, after, [{ old: [line], new: [line] }]);
  };
  assert.deepEqual(touched('  return 1;', '  return 3;'), { names: ['helper'] });
  assert.match(touched('export function run() {', 'export function run(x) {').reason, /fora de corpo/);
  assert.match(touched('export const VALUE = 2;', 'export const VALUE = 3;').reason, /fora de corpo/);
  assert.match(touched('function helper() {', 'function ajudante() {').reason, /declarações/);
  assert.match(touchedFunctions('lib/alpha.js', ALPHA, ALPHA, []).reason, /sem trecho/);
  assert.deepEqual(parseHunks('@@ -4,0 +5,2 @@\n@@ -9 +11 @@'), [{ old: [4.5], new: [5, 6] }, { old: [9], new: [11] }]);
  const py = 'def a():\n    return 1\n\nclass B:\n    x = 1\n';
  assert.deepEqual(touchedFunctions('m.py', py, py.replace('return 1', 'return 2'), [{ old: [2], new: [2] }]), { names: ['a'] });
  assert.match(touchedFunctions('m.py', py, py.replace('x = 1', 'x = 2'), [{ old: [5], new: [5] }]).reason, /fora de corpo/);
});

test('CA-C4-8: MCP e CLI respondem igual; tools/list cabe em 8.540 bytes sem propriedade nova no grafo', async () => {
  const dir = await tree(PROJECT);
  const request = { query: 'callers', target: 'lib/alpha.js#run' };
  const direct = await graphQuery(dir, request);
  assert.deepEqual(await callTool(dir, 'nano_inspect', { target: 'overview', graph: request }), direct);
  const cli = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'bin/nanoctl.js'), 'graph', 'callers', 'lib/alpha.js#run', '--json'], { cwd: dir, encoding: 'utf8' }));
  assert.deepEqual(cli, direct);
  const list = servedToolList(dir);
  assert.ok(Buffer.byteLength(JSON.stringify(list)) <= 8540);
  const graph = list.find((tool) => tool.name === 'nano_inspect').inputSchema.properties.graph;
  assert.deepEqual(Object.keys(graph.properties), ['query', 'target', 'depth', 'base']);
  assert.deepEqual(graph.properties.query.enum, ['deps', 'dependents', 'impact', 'map', 'symbols', 'callers']);
});

test('CA-C4-9: no repositório do engine, callers de loadGraph lista importadores reais', async () => {
  const source = ['src', 'core', 'graph'].join('/');
  const result = (await graphQuery(ROOT, { query: 'callers', target: `${source}.js#loadGraph` })).graph;
  const files = result.callers.map((item) => item.file);
  for (const expected of ['affected', 'seed-context', 'start', 'mutation-run'].map((name) => `src/core/${name}.js`)) assert.ok(files.includes(expected), `faltou ${expected}`);
  assert.equal(result.precision, 'lexical');
});
