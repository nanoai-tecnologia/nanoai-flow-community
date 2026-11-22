import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGraph } from '../src/core/graph.js';
import { graphQuery, repoMap, renderGraph } from '../src/core/graph-query.js';

// Graph tests over the engine repository itself. They name real engine paths,
// so they depend on most of the code graph; the graph tests over small
// synthetic projects stay in graph.test.js, which then depends on the graph
// modules only (spec 006, CA-15).

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

test('CA-14: impact src/core/runner.js inclui tests/runtime.test.js e quem importa runner.js', async () => {
  const { graph } = await graphQuery(ROOT, { query: 'impact', target: 'src/core/runner.js', depth: 10 });
  for (const expected of ['tests/runtime.test.js', 'tests/gate-parallel.test.js', 'tests/slots.test.js']) assert.ok(graph.tests.includes(expected), `faltou ${expected}`);
  assert.ok(graph.nodes > 10);
  assert.equal(graph.stale, false);
  assert.match(renderGraph({ graph }), /testes alcançados:/);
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
