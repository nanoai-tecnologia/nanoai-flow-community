import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGraph, isTestFile, testsReaching, graphFile } from '../src/core/graph.js';
import { graphQuery, repoMap, renderGraph, normalizeTarget } from '../src/core/graph-query.js';
import { affectedPlan } from '../src/core/affected.js';
import { extractImports, extractExports } from '../src/core/analyzers/imports.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function tree(files) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-graph-'));
  for (const [rel, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), content);
  }
  return dir;
}

function git(dir, ...args) {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
}

async function repo(files) {
  const dir = await tree(files);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

const SMALL = {
  'src/a.js': "import { b } from './b.js';\nexport function a() { return b(); }\n",
  'src/b.js': "import { c } from './util/c.js';\nexport const b = () => c();\n",
  'src/util/c.js': 'export function c() { return 1; }\n',
  'src/solo.js': 'export const solo = 1;\n',
  'tests/a.test.js': "import { a } from '../src/a.js';\n",
  'tests/c.test.js': "import { c } from '../src/util/c.js';\n",
  'tests/cli.test.js': "const cli = path.join(ROOT, 'bin', 'tool.js');\n",
  // Names another test in a string: data, not an edge (it would inherit a.test's reach).
  'tests/meta.test.js': "const expected = ['tests/a.test.js'];\n",
  'bin/tool.js': "import '../src/solo.js';\n"
};

test('CA-12: grafo do engine contém arestas de import conhecidas de src/core', async () => {
  const graph = await loadGraph(ROOT);
  const edges = [
    // Gates live in gates.js; checks.js composes them with the capability reports.
    ['src/core/checks.js', 'src/core/gates.js'], ['src/core/gates.js', 'src/core/runner.js'], ['src/core/gates.js', 'src/core/commands.js'], ['src/core/gates.js', 'src/core/policy.js'],
    ['src/core/gates.js', 'src/core/verification.js'], ['src/core/runner.js', 'src/core/commands.js'], ['src/core/runner.js', 'src/core/progress.js'],
    ['src/core/runtime.js', 'src/core/runner.js'], ['src/core/mcp.js', 'src/core/mcp-tools.js'], ['src/core/policy.js', 'src/core/yaml.js'],
    // The CLI reaches the core through literal dynamic imports in modules.js:
    // `import('...')` must still be an edge, or --affected would miss CLI tests.
    ['src/cli/main.js', 'src/cli/modules.js'], ['src/cli/modules.js', 'src/core/flow.js'], ['src/cli/modules.js', 'src/core/gates.js']
  ];
  for (const [from, to] of edges) assert.ok(graph.deps[from]?.includes(to), `faltou ${from} → ${to}`);
});

test('CA-13: alterar 1 arquivo relê só esse nó', async () => {
  const dir = await tree(SMALL);
  const first = await loadGraph(dir);
  assert.equal(first.reread, Object.keys(SMALL).length);
  assert.equal((await loadGraph(dir)).reread, 0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await writeFile(path.join(dir, 'src/b.js'), "import { c } from './util/c.js';\nexport const b = () => c() + 1;\n");
  const second = await loadGraph(dir);
  assert.equal(second.reread, 1);
  assert.deepEqual(second.deps['src/b.js'], ['src/util/c.js']);
  assert.equal(JSON.parse(await readFile(graphFile(dir), 'utf8')).version, 1);
});

test('CA-14: impact src/core/runner.js inclui tests/runtime.test.js e quem importa runner.js', async () => {
  const { graph } = await graphQuery(ROOT, { query: 'impact', target: 'src/core/runner.js', depth: 10 });
  for (const expected of ['tests/runtime.test.js', 'tests/gate-parallel.test.js', 'tests/slots.test.js']) assert.ok(graph.tests.includes(expected), `faltou ${expected}`);
  assert.ok(graph.nodes > 10);
  assert.equal(graph.stale, false);
  assert.match(renderGraph({ graph }), /testes alcançados:/);
});

test('deps, dependents e impact em projeto pequeno; literal de caminho vira aresta', async () => {
  const dir = await tree(SMALL);
  assert.deepEqual((await graphQuery(dir, { query: 'deps', target: 'src/a.js' })).graph.files, ['src/b.js']);
  assert.deepEqual((await graphQuery(dir, { query: 'dependents', target: 'src/util/c.js' })).graph.files, ['src/b.js', 'tests/c.test.js']);
  const impact = (await graphQuery(dir, { query: 'impact', target: 'src/util/c.js' })).graph;
  assert.deepEqual(impact.tests, ['tests/a.test.js', 'tests/c.test.js']);
  assert.deepEqual(impact.levels.map((level) => level.items), [['src/b.js', 'tests/c.test.js'], ['src/a.js'], ['tests/a.test.js']]);
  assert.deepEqual((await graphQuery(dir, { query: 'impact', target: 'src/solo.js' })).graph.tests, ['tests/cli.test.js']);
  assert.deepEqual((await graphQuery(dir, { query: 'deps', target: 'tests/meta.test.js' })).graph.files, []);
  assert.equal((await graphQuery(dir, { query: 'deps', target: 'nao/existe.js' })).graph.inGraph, false);
  await assert.rejects(graphQuery(dir, { query: 'deps', target: '../fora.js' }), /fora do repositório/);
  await assert.rejects(graphQuery(dir, { query: 'xyz', target: 'src/a.js' }), /consulta inválida/);
  assert.throws(() => normalizeTarget(dir, ''), /alvo obrigatório/);
});

test('CA-36: map respeita map_budget_tokens (caracteres/3,2) e é determinístico', async () => {
  const graph = await loadGraph(ROOT);
  const small = repoMap(graph, 100);
  assert.ok(small.lines.join('\n').length / 3.2 <= 100);
  assert.ok(small.tokens <= 100 && small.lines.length > 0 && small.omitted > 0);
  assert.deepEqual(repoMap(await loadGraph(ROOT), 100), small);
  const full = (await graphQuery(ROOT, { query: 'map' })).graph;
  assert.ok(full.tokens <= 1000);
  assert.match(full.lines.join('\n'), /src\/core\/fs\.js: /);
});

test('extração de imports por linguagem (JS, Python, PHP, Go, Java)', () => {
  assert.deepEqual(extractImports('a.js', "import x from './x.js';\nexport { y } from \"../y\";\nconst z = require('./z');\nimport 'lodash';\n// import './comentado.js'"), ['../y', './x.js', './z', 'ref:x.js']);
  assert.deepEqual(extractImports('m.py', 'import os, pkg.mod as m\nfrom .irmao import f\nfrom . import vizinho'), ['py:.', 'py:.irmao', 'py:.irmao.f', 'py:.vizinho', 'py:os', 'py:pkg.mod']);
  assert.deepEqual(extractImports('a.php', "<?php\nuse App\\Models\\User;\nrequire_once 'lib/helper.php';"), ['class:App/Models/User.php', 'lib/helper.php']);
  assert.deepEqual(extractImports('a.go', 'import (\n  "fmt"\n  "ex.com/m/pkg/util"\n)'), ['go:ex.com/m/pkg/util', 'go:fmt']);
  assert.deepEqual(extractImports('A.java', 'import com.ex.Service;\nimport java.util.*;'), ['class:com/ex/Service.java']);
  assert.deepEqual(extractImports('README.md', 'import x'), []);
  assert.deepEqual(extractExports('a.js', 'export function um() {}\nexport const dois = 2;\nexport { tres, quatro as cinco };'), ['um', 'dois', 'tres', 'cinco']);
  assert.deepEqual(extractExports('a.py', 'def publica():\n    pass\nclass Coisa:\n    pass'), ['publica', 'Coisa']);
});

test('resolução por linguagem liga Python, PHP, Go e Java', async () => {
  const dir = await tree({
    'go.mod': 'module ex.com/m\n', 'pkg/util/u.go': 'package util\n', 'cmd/main.go': 'import "ex.com/m/pkg/util"\n',
    'app/models/user.py': 'X = 1\n', 'app/service.py': 'from app.models import user\nfrom .models.user import X\n',
    'src/Models/User.php': '<?php class User {}', 'src/Http/Controller.php': '<?php\nuse App\\Models\\User;\n',
    'src/main/java/com/ex/Service.java': 'class Service {}', 'src/main/java/com/ex/App.java': 'import com.ex.Service;\n'
  });
  const graph = await loadGraph(dir);
  assert.deepEqual(graph.deps['cmd/main.go'], ['pkg/util/u.go']);
  assert.deepEqual(graph.deps['app/service.py'], ['app/models/user.py']);
  assert.deepEqual(graph.deps['src/Http/Controller.php'], ['src/Models/User.php']);
  assert.deepEqual(graph.deps['src/main/java/com/ex/App.java'], ['src/main/java/com/ex/Service.java']);
});

test('isTestFile reconhece convenções de teste das linguagens', () => {
  for (const file of ['tests/x.js', 'src/a.test.ts', 'pkg/a_test.go', 'test_a.py', 'app/a_test.py', 'src/test/java/ATest.java', '__tests__/a.js']) assert.ok(isTestFile(file), file);
  assert.equal(isTestFile('src/core/runner.js'), false);
});

test('CA-15/CA-16: --affected roda só os testes que alcançam o diff; config força suíte completa', async () => {
  const dir = await repo({ ...SMALL, 'package.json': '{}\n', 'README.md': '# x\n' });
  await writeFile(path.join(dir, 'src/util/c.js'), 'export function c() { return 2; }\n');
  await writeFile(path.join(dir, 'README.md'), '# y\n');
  const plan = await affectedPlan(dir);
  // 4 tests in SMALL; tests/meta.test.js only names a.test.js, so it is not selected.
  assert.deepEqual([plan.mode, plan.tests, plan.totalTests], ['affected', ['tests/a.test.js', 'tests/c.test.js'], 4]);
  for (const [file, reason] of [['package.json', /config/], ['.nano/commands.yml', /config/], ['.nano/policies/quality.yml', /config/], ['package-lock.json', /config/], ['dados.json', /fora do grafo/]]) {
    const scratch = await repo({ ...SMALL, 'package.json': '{}\n' });
    await mkdir(path.dirname(path.join(scratch, file)), { recursive: true });
    await writeFile(path.join(scratch, file), 'x: 1\n');
    const forced = await affectedPlan(scratch);
    assert.equal(forced.mode, 'full', file);
    assert.match(forced.fallbackReason, reason, file);
  }
});

test('--affected sem git cai para a suíte completa com motivo', async () => {
  const dir = await tree(SMALL);
  const plan = await affectedPlan(dir, { base: 'HEAD' });
  assert.equal(plan.mode, 'full');
  assert.match(plan.fallbackReason, /sem git/);
  assert.deepEqual(testsReaching(await loadGraph(dir), ['src/b.js']), ['tests/a.test.js']);
});
