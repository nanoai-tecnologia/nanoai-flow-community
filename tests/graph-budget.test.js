import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadGraph } from '../src/core/graph.js';

// Spec 006, RNF-04: incremental graph < 1 s for 1 changed file in a repository
// of 5,000 files. Under load (parallel suites, an eval on the same machine) the
// bound is relative, as in tamper-snapshot.test.js: no more than 4x the bare
// work an incremental refresh cannot skip (list + stat every file, read one).
// No git: `git add` of 5,000 files takes tens of seconds on a loaded Windows
// runner, and the walk without git lists the same files.

const FILES = 5000;
const DIRS = 50;
const rel = (index) => `src/m${index % DIRS}/f${index}.js`;
const source = (index) => `import { v${index - 1} } from '../m${(index - 1) % DIRS}/f${index - 1}.js';\nexport const v${index} = ${index};\n`;

async function bigTree() {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-graph-5k-'));
  for (let dir = 0; dir < DIRS; dir += 1) await mkdir(path.join(root, 'src', `m${dir}`), { recursive: true });
  // In batches: 5,000 writes at once can exhaust file handles (EMFILE).
  for (let start = 0; start < FILES; start += 250) {
    await Promise.all(Array.from({ length: 250 }, (_, offset) => start + offset).map((index) => writeFile(path.join(root, rel(index)), source(index))));
  }
  return root;
}

async function bareRefresh(root) {
  const started = performance.now();
  const names = (await readdir(root, { recursive: true })).filter((name) => name.endsWith('.js'));
  for (let index = 0; index < names.length; index += 250) await Promise.all(names.slice(index, index + 250).map((name) => stat(path.join(root, name))));
  await readFile(path.join(root, rel(0)), 'utf8');
  return performance.now() - started;
}

async function best(runs, measure) {
  let fastest = Infinity;
  for (let index = 0; index < runs; index += 1) fastest = Math.min(fastest, await measure());
  return fastest;
}

test('RNF-04: grafo incremental com 1 arquivo alterado em 5 mil arquivos dentro do orçamento', async (t) => {
  const root = await bigTree();
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal((await loadGraph(root)).reread, FILES, 'primeira carga lê tudo');
  let round = 0;
  const incremental = await best(3, async () => {
    round += 1;
    // A new size every round: the refresh does not hinge on the file system's
    // mtime granularity.
    await writeFile(path.join(root, rel(7)), `${source(7)}// ${'x'.repeat(round)}\n`);
    const started = performance.now();
    const graph = await loadGraph(root);
    const elapsed = performance.now() - started;
    assert.equal(graph.reread, 1, 'só o arquivo tocado é relido');
    assert.deepEqual(graph.deps[rel(8)], [rel(7)]);
    return elapsed;
  });
  const bare = await best(3, () => bareRefresh(root));
  t.diagnostic(`incremental ${incremental.toFixed(0)} ms; listagem+stat crua ${bare.toFixed(0)} ms`);
  assert.ok(incremental < 1000 || incremental < bare * 4, `incremental ${incremental.toFixed(0)} ms (cru ${bare.toFixed(0)} ms)`);
});
