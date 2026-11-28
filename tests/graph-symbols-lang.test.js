import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { graphQuery } from '../src/core/graph-query.js';
import { loadGraph, graphFile } from '../src/core/graph.js';
import { callersOf, fallbackOf } from '../src/core/graph-symbols.js';
import { extractImports } from '../src/core/analyzers/imports.js';
import { rawSymbols, extractSymbols, supportsSymbols } from '../src/core/analyzers/symbols.js';
import { decode } from '../src/core/analyzers/symbol-common.js';
import { touchedFunctions } from '../src/core/symbol-affected.js';

// Spec 007 C4 for Go, Java, PHP and CommonJS exports: `symbols`, `callers` and
// `impact` on small synthetic projects, lexical like JS/TS and Python. Files of
// one package or namespace see each other without imports: those are graph
// edges, and a symbol query names them as doubts instead of missing callers.

async function tree(files) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-symbols-lang-'));
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), content);
  }
  return dir;
}

const ask = async (dir, query, target) => (await graphQuery(dir, { query, target })).graph;
const names = (result) => result.symbols.map((item) => [item.name, item.kind, item.line, item.end, item.exported]);

const GO = {
  'go.mod': 'module example.com/app\n',
  'store/repo.go': 'package store\n\n// Helper() in a comment\nfunc Helper() int {\n\treturn 1\n}\n\ntype Repo struct {\n\tID int\n}\n\nfunc (r *Repo) Save() error {\n\treturn nil\n}\n\nfunc NewRepo() *Repo { return &Repo{} }\n\nfunc hidden() {}\n\nvar (\n\tLimit = 3\n\tcount int\n)\n',
  'store/other.go': 'package store\n\nfunc Other() int { hidden(); return 2 }\n',
  'store/repo_test.go': 'package store\n\nfunc TestHelper() { Helper() }\n',
  'cmd/main.go': 'package main\n\nimport (\n\t"fmt"\n\t"example.com/app/store"\n)\n\nfunc main() {\n\tfmt.Println(store.Helper() + store.Other())\n}\n',
  'cmd/main_test.go': 'package main\n',
  'api/handler.go': 'package api\n\nimport st "example.com/app/store"\n\nfunc Handle() {\n\tvar r st.Repo\n\t_ = r.Save()\n}\n',
  'api/handler_test.go': 'package api_test\n\nimport "example.com/app/api"\n\nfunc TestHandle() { api.Handle() }\n'
};

test('C4 Go: símbolos (com var agrupado), chamadores por pacote e mesmo pacote como dúvida, nunca em silêncio', async () => {
  const dir = await tree(GO);
  const symbols = await ask(dir, 'symbols', 'store/repo.go');
  assert.deepEqual([symbols.supported, symbols.precision], [true, 'lexical']);
  assert.deepEqual(names(symbols), [['Helper', 'function', 4, 6, ['Helper']], ['Repo', 'type', 8, 10, ['Repo']], ['Repo.Save', 'function', 12, 14, ['Repo']], ['NewRepo', 'function', 16, 16, ['NewRepo']], ['hidden', 'function', 18, 18, []], ['Limit', 'const', 21, 21, ['Limit']], ['count', 'const', 22, 22, []]]);
  const helper = await ask(dir, 'callers', 'store/repo.go#Helper');
  assert.deepEqual([helper.callers, helper.fallback.reasons, helper.fallback.files], [[{ file: 'cmd/main.go', lines: [9] }], ['package-scope'], ['store/other.go', 'store/repo_test.go']]);
  assert.deepEqual((await ask(dir, 'callers', 'store/other.go#Other')).callers, [{ file: 'cmd/main.go', lines: [9] }], 'pacote com vários arquivos');
  assert.deepEqual((await ask(dir, 'callers', 'store/repo.go#Save')).callers, [{ file: 'api/handler.go', lines: [6] }], 'método = usos do tipo receptor');
  assert.deepEqual((await ask(dir, 'callers', 'store/repo.go#hidden')).fallback.files, ['store/other.go', 'store/repo_test.go'], 'nome não exportado: o pacote é dúvida');
  const file = await ask(dir, 'impact', 'store/repo.go');
  assert.deepEqual(file.tests, ['api/handler_test.go', 'cmd/main_test.go', 'store/repo_test.go'], 'teste do mesmo pacote alcança sem import');
  assert.ok((await ask(dir, 'impact', 'store/repo.go#Helper')).tests.every((item) => file.tests.includes(item)));
  assert.deepEqual(rawSymbols('x.go', 'package x\n\nimport . "example.com/app/store"\n').u, [['wildcard-import', 'go:example.com/app/store', 3]]);
  const twice = await tree({ 'go.mod': 'module m\n', 'x/a.go': 'package x\n\ntype A struct{}\n\nfunc (a *A) Run() {}\n\ntype B struct{}\n\nfunc (b *B) Run() {}\n' });
  const ambiguous = await ask(twice, 'callers', 'x/a.go#Run');
  assert.deepEqual([ambiguous.found, ambiguous.fallback.reasons, (await ask(twice, 'callers', 'x/a.go#A.Run')).found], [false, ['ambiguous-symbol'], true]);
});

const JAVA_UTIL = 'package com.acme.util;\n\npublic class Strings {\n  public static final int MAX = 3;\n\n  public static String join(String[] xs) {\n    return clean(String.join(",", xs));\n  }\n\n  private static String clean(String s) {\n    return s.trim(); // join() here is a comment\n  }\n\n  public String upper(String s) {\n    return s.toUpperCase();\n  }\n\n  @Override public String toString() {\n    return "s";\n  }\n}\n';
const JAVA_APPS = { App: 'Strings.join(xs)', Report: 'join(xs)', Limits: 'String.valueOf(Strings.MAX)', Shout: 'new Strings().upper(xs[0])' };
const JAVA = {
  'src/main/java/com/acme/util/Strings.java': JAVA_UTIL,
  ...Object.fromEntries(Object.entries(JAVA_APPS).map(([name, body]) => {
    const pkg = `com.acme.${name.toLowerCase()}`;
    const use = name === 'Report' ? 'import static com.acme.util.Strings.join;' : 'import com.acme.util.Strings;';
    return [`src/main/java/${pkg.replace(/\./g, '/')}/${name}.java`, `package ${pkg};\n\n${use}\n\npublic class ${name} {\n  String run(String[] xs) { return ${body}; }\n}\n`];
  })),
  ...Object.fromEntries(Object.keys(JAVA_APPS).map((name) => [`src/test/java/com/acme/${name.toLowerCase()}/${name}Test.java`, `package com.acme.${name.toLowerCase()};\n\nclass ${name}Test {\n  void t() { new ${name}(); }\n}\n`]))
};

test('C4 Java: membros (anotação na linha), import estático, instance-use e testes do mesmo pacote sem import', async () => {
  const dir = await tree(JAVA);
  const target = 'src/main/java/com/acme/util/Strings.java';
  assert.deepEqual(names(await ask(dir, 'symbols', target)), [
    ['Strings', 'class', 3, 21, ['Strings']], ['Strings.MAX', 'const', 4, 4, ['MAX']], ['Strings.join', 'function', 6, 8, ['join']],
    ['Strings.clean', 'function', 10, 12, []], ['Strings.upper', 'function', 14, 16, ['upper']], ['Strings.toString', 'function', 18, 20, ['toString']]
  ]);
  const callers = await ask(dir, 'callers', `${target}#join`);
  assert.deepEqual(callers.callers, [{ file: 'src/main/java/com/acme/app/App.java', lines: [6] }, { file: 'src/main/java/com/acme/report/Report.java', lines: [6] }]);
  assert.deepEqual([callers.internal, callers.fallback.reasons, callers.fallback.files], [[], ['instance-use'], ['src/main/java/com/acme/shout/Shout.java']]);
  const impact = await ask(dir, 'impact', `${target}#clean`);
  assert.deepEqual(impact.symbols, ['Strings.join', 'Strings.clean'], 'o corpo do método é dele, não da classe');
  assert.deepEqual(impact.tests.map((file) => path.posix.basename(file)), ['AppTest.java', 'ReportTest.java', 'ShoutTest.java']);
  assert.equal(impact.fileTests, 4);
  assert.deepEqual(extractImports('A.java', 'package com.ex;\nimport static com.ex.U.m;\nimport java.util.*;\n'), ['class:com/ex/U.java', 'ns:com.ex']);
});

const PHP = {
  'src/Util/Strings.php': "<p>It's HTML</p>\n<?php\nnamespace App\\Util;\n\nclass Strings {\n    const SEP = ',';\n\n    public static function join(array $xs): string {\n        return implode(self::SEP, $xs); # Strings::join in a comment\n    }\n\n    private function hidden() {}\n}\n",
  'lib/helpers.php': "<?php\nfunction fmt($x) {\n    return \"<$x>\";\n}\n",
  'src/Report.php': "<?php\nnamespace App;\n\nuse App\\Util\\{Strings, Other as O};\nuse function App\\Util\\fmt_all;\nrequire_once '../lib/helpers.php';\n\nfunction report(array $xs) {\n    $note = <<<TXT\n    It's Strings::join in a heredoc\n    TXT;\n    return fmt(Strings::join($xs));\n}\n",
  'src/Other.php': "<?php\nnamespace App\\Other;\n\nuse App\\Util\\Strings as S;\n\nfunction sep() {\n    return S::SEP;\n}\n",
  'tests/ReportTest.php': "<?php\nrequire_once '../src/Report.php';\n",
  'tests/OtherTest.php': "<?php\nrequire_once '../src/Other.php';\n"
};

test('C4 PHP: HTML e heredoc fora do código, use em grupo, use function e require como dúvida, impacto', async () => {
  const dir = await tree(PHP);
  assert.deepEqual(names(await ask(dir, 'symbols', 'src/Util/Strings.php')), [['Strings', 'class', 5, 13, ['Strings']], ['Strings.SEP', 'const', 6, 6, ['SEP']], ['Strings.join', 'function', 8, 10, ['join']], ['Strings.hidden', 'function', 12, 12, []]]);
  assert.deepEqual((await ask(dir, 'callers', 'src/Util/Strings.php#join')).callers, [{ file: 'src/Report.php', lines: [12] }]);
  assert.deepEqual((await ask(dir, 'callers', 'src/Util/Strings.php#SEP')).callers, [{ file: 'src/Other.php', lines: [7] }]);
  assert.deepEqual((await ask(dir, 'symbols', 'src/Report.php')).fallback.reasons, ['use-function', 'wildcard-import']);
  const fmt = await ask(dir, 'callers', 'lib/helpers.php#fmt');
  assert.deepEqual([fmt.found, fmt.callers, fmt.fallback.reasons, fmt.fallback.files], [true, [], ['wildcard-import'], ['src/Report.php']]);
  assert.deepEqual((await ask(dir, 'impact', 'src/Util/Strings.php#join')).tests, ['tests/ReportTest.php']);
  assert.deepEqual((await ask(dir, 'impact', 'lib/helpers.php#fmt')).tests, ['tests/ReportTest.php'], 'o fallback alcança os testes do arquivo que faz require');
  assert.deepEqual(extractImports('a.php', "<?php\nnamespace App;\nuse App\\M\\{A, B as C};\nuse function App\\f;\n"), ['class:App/M/A.php', 'class:App/M/B.php', 'ns:App']);
});

const CJS = {
  'lib/legacy.js': "function run() {\n  return helper();\n}\nfunction helper() {\n  return 1;\n}\nmodule.exports = {\n  run,\n  begin: run,\n  twice: (n) => n * 2\n};\n",
  'app/old.js': "const { run } = require('../lib/legacy.js');\nrun();\n",
  'app/alias.js': "const { begin } = require('../lib/legacy.js');\nbegin();\n",
  'app/ns.js': "const legacy = require('../lib/legacy.js');\nlegacy.run();\nlegacy.twice(2);\n",
  'tests/old.test.js': "require('../app/old.js');\n",
  'tests/ns.test.js': "require('../app/ns.js');\n"
};

test('C4 CommonJS: module.exports e exports.x nomeiam o que sai do módulo; forma ilegível segue em dúvida', async () => {
  const dir = await tree(CJS);
  const callers = await ask(dir, 'callers', 'lib/legacy.js#run');
  assert.deepEqual(callers.callers, [{ file: 'app/alias.js', lines: [2] }, { file: 'app/ns.js', lines: [2] }, { file: 'app/old.js', lines: [2] }]);
  assert.deepEqual([callers.internal, callers.fallback], [[], undefined], 'a lista de exports não é uso local');
  assert.deepEqual((await ask(dir, 'callers', 'lib/legacy.js#twice')).callers, [{ file: 'app/ns.js', lines: [3] }]);
  assert.deepEqual((await ask(dir, 'impact', 'lib/legacy.js#helper')).symbols, ['run', 'helper']);
  const named = rawSymbols('lib/a.js', 'function f() {}\nexports.f = f;\nmodule.exports.g = function () {};\n');
  assert.deepEqual(named.s.map(([name, kind, line, end, list]) => [name, kind, line, end, list]), [['f', 'function', 1, 1, ['f']], ['g', 'function', 3, 3, ['g']]]);
  assert.deepEqual(rawSymbols('lib/b.js', 'function f() {}\nmodule.exports = f;\n').s[0][4], ['default']);
  assert.deepEqual(rawSymbols('lib/e.js', 'function run() {}\nexports.x = make()\nrun;\n').s.map(([name, , , , list]) => [name, list]), [['run', []], ['x', ['x']]], 'o valor é o da própria linha');
  assert.deepEqual(decode(extractSymbols('lib/c.js', 'module.exports = make();\nmodule.exports[key] = 1;\n')).unsure, [{ reason: 'commonjs-exports', spec: null, line: 1 }]);
  assert.deepEqual([supportsSymbols('a.php'), supportsSymbols('a.go'), supportsSymbols('A.java'), supportsSymbols('a.rb')], [true, true, true, false]);
  const opaque = 'function f() {\n  return 1;\n}\nmodule.exports = make(f);\n';
  assert.match(touchedFunctions('lib/d.js', opaque, opaque.replace('return 1', 'return 2'), [{ old: [2], new: [2] }]).reason, /CommonJS/, '--affected não estreita export ilegível');
});

test('C4: marca por linguagem relê só os arquivos dela; dependente sem análise vira unsupported-language', async () => {
  const mixed = await tree({ 'a.py': 'X = 1\n', 'b.py': 'Y = 2\n', 'lib/a.js': 'export function run() {}\n' });
  const graph = await loadGraph(mixed);
  const stored = JSON.parse(await readFile(graphFile(mixed), 'utf8'));
  await writeFile(graphFile(mixed), JSON.stringify({ ...stored, symbols: { ...stored.symbols, '.py': 0 } }));
  assert.equal((await loadGraph(mixed)).reread, 2, 'só os .py, cuja marca mudou');
  graph.nodes['app/view.kt'] = { imports: [] };
  graph.dependents['lib/a.js'] = ['app/view.kt'];
  assert.deepEqual(fallbackOf(callersOf(graph, 'lib/a.js', ['run'])), { reasons: ['unsupported-language'], files: ['app/view.kt'] });
});
