import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDag, waves, topoLevels } from '../src/core/dag.js';
import { decomposeDag, waveWidth } from '../src/core/dag-plan.js';
import { decomposeWorkItem } from '../src/core/work-items.js';
import { worktreeRequest } from '../src/core/git.js';
import { callTool, toolList, legacyToolList } from '../src/core/mcp-tools.js';
import { surfaceStep } from '../src/core/mcp-surface.js';
import { tempDir, project, issue, NARROW } from './dag-fixture.js';

// Spec 007, C2: DAG decomposition, waves bounded by capacity and the MCP/CLI
// surface (CA-C2-1..CA-C2-5, CA-C2-10). Integration and scope live in
// dag-integrate.test.js; few files on purpose, since the graph test keeps a
// tight window of tests around runner.js.

test('CA-C2-1: três subtarefas geram plano ready, dependência inferida pelo import e branch/worktree de createWorktree', async () => {
  const root = await project();
  const result = await decomposeDag(root, 'P', { capacity: NARROW });
  const { plan } = result;
  assert.equal(plan.status, 'ready');
  const byId = Object.fromEntries(plan.subtasks.map((item) => [item.id, item]));
  assert.deepEqual(byId.B.dependsOn, ['A']);
  assert.match(byId.B.edges[0].via, /^import src\/b\.js → src\/a\.js$/);
  assert.deepEqual(byId.A.dependsOn, []);
  assert.deepEqual(byId.B.acceptance, ['CA-P']);
  assert.deepEqual(byId.C.acceptance, ['CA-C']);
  for (const item of plan.subtasks) {
    const request = worktreeRequest('feat', item.id, item.title);
    assert.equal(item.branch, request.branch);
    assert.equal(item.worktree, request.dir);
  }
  const stored = JSON.parse(await readFile(path.join(root, result.planFile), 'utf8'));
  assert.deepEqual(stored.waves, plan.waves);
});

test('CA-C2-2: globs sobrepostos e caminho literal novo geram blocked, sem ondas e next humano', async () => {
  const overlap = buildDag([{ id: 'A', files: ['src/**'] }, { id: 'B', files: ['src/b.js'] }], { known: ['src/b.js', 'src/a.js'] });
  assert.equal(overlap.status, 'blocked');
  assert.deepEqual(overlap.conflicts, [{ file: 'src/b.js', subtasks: ['A', 'B'] }]);
  assert.deepEqual(overlap.waves, []);
  const literal = buildDag([{ id: 'A', files: ['lib/**'] }, { id: 'B', files: ['lib/novo.js'] }], { known: [] });
  assert.deepEqual(literal.conflicts, [{ file: 'lib/novo.js', subtasks: ['A', 'B'] }]);
  const root = await project([issue('A', { parent: 'P', files: ['src/*.js'] }), issue('B', { parent: 'P', files: ['src/b.js'] })]);
  const result = await decomposeDag(root, 'P', { width: 2 });
  assert.equal(result.plan.status, 'blocked');
  assert.equal(result.next.length, 1);
  assert.equal(result.next[0].tool, null);
  assert.match(result.next[0].fix.join('\n'), /src\/b\.js: A e B/);
});

test('CA-C2-3: ciclo explícito e inferido são erro com a cadeia; dependsOn desconhecido e subtarefa sem files bloqueiam', () => {
  const explicit = [{ id: 'A', files: ['a.js'], dependsOn: ['B'] }, { id: 'B', files: ['b.js'], dependsOn: ['A'] }];
  assert.throws(() => buildDag(explicit), /ciclo de dependências: A → B → A .*explicit/);
  const inferred = [{ id: 'A', files: ['src/a.js'] }, { id: 'B', files: ['src/b.js'] }];
  const deps = { 'src/a.js': ['src/b.js'], 'src/b.js': ['src/a.js'] };
  assert.throws(() => buildDag(inferred, { known: ['src/a.js', 'src/b.js'], deps }), /ciclo de dependências: A → B → A .*import src\/a\.js → src\/b\.js/);
  const unknown = buildDag([{ id: 'A', files: ['a.js'], dependsOn: ['Z'] }, { id: 'B' }]);
  assert.equal(unknown.status, 'blocked');
  assert.deepEqual(unknown.problems, ['B: subtarefa sem files (globs que ela possui)', 'A: dependsOn Z não é subtarefa irmã']);
});

test('CA-C2-4: ondas respeitam a ordem topológica e a largura vem de min(maxSubagents, maxHeavyCommands)', async () => {
  const subtasks = [{ id: 'A', files: ['a.js'] }, { id: 'B', files: ['b.js'], dependsOn: ['A'] }, { id: 'C', files: ['c.js'] }, { id: 'D', files: ['d.js'], dependsOn: ['B', 'C'] }];
  assert.deepEqual(buildDag(subtasks, { width: 1 }).waves, [['A'], ['C'], ['B'], ['D']]);
  assert.deepEqual(buildDag(subtasks, { width: 2 }).waves, [['A', 'C'], ['B'], ['D']]);
  assert.deepEqual(waves(topoLevels(['X', 'Y', 'Z'], []), 2), [['X', 'Y'], ['Z']]);
  const width = await waveWidth('.', { capacity: NARROW });
  assert.deepEqual(width, { width: 2, maxSubagents: 8, maxHeavyCommands: 2, source: 'capacity' });
  assert.equal((await waveWidth('.', { capacity: { recommend: { maxSubagents: { value: 1 }, maxHeavyCommands: { value: 4 } } } })).width, 1);
});

test('CA-C2-5: next do decompose traz a primeira onda como nano_plan worktree; issue sem subtarefas mantém os seis work items', async () => {
  const root = await project();
  const result = await decomposeWorkItem(root, 'P', { capacity: NARROW });
  assert.deepEqual(result.plan.waves, [['A', 'C'], ['B']]);
  assert.deepEqual(result.next.map((step) => step.args.id), ['A', 'C']);
  assert.equal(result.next[0].tool, 'nano_create_worktree');
  assert.equal(result.next[0].cli, 'nanoctl worktree create feat A parte A');
  assert.deepEqual(surfaceStep(result.next[0]).args, { action: 'worktree', type: 'feat', id: 'A', title: 'parte A' });
  const viaMcp = await callTool(root, 'nano_plan', { action: 'decompose', title: 'P', capacity: NARROW });
  assert.equal(viaMcp.next[0].tool, 'nano_plan');
  const legacy = await decomposeWorkItem(root, 'A', {});
  assert.equal(legacy.length, 6);
});

test('CA-C2-10: tools/list só ganha integrate no enum de nano_check e cabe em 8.540 bytes; a ação chega à integração (MCP e CLI)', async () => {
  const schema = toolList().find((tool) => tool.name === 'nano_check').inputSchema;
  const legacy = legacyToolList().filter((tool) => ['nano_run_check', 'nano_run_command', 'nano_rank_candidates'].includes(tool.name));
  const union = new Set([...legacy.flatMap((tool) => Object.keys(tool.inputSchema.properties)), 'action']);
  assert.deepEqual(Object.keys(schema.properties).sort(), [...union].sort());
  assert.deepEqual(schema.properties.action.enum, ['check', 'command', 'rank', 'integrate']);
  assert.ok(Buffer.byteLength(JSON.stringify(toolList())) <= 8540);
  const root = await tempDir();
  await assert.rejects(callTool(root, 'nano_check', { action: 'integrate' }), /issue mãe obrigatória/);
  await assert.rejects(callTool(root, 'nano_check', { action: 'integrate', issue: 'P' }), /plano de P não encontrado/);
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/nanoctl.js', import.meta.url)), 'check', '--integrate', '--issue', 'P'], { cwd: root, encoding: 'utf8' });
  assert.notEqual(cli.status, 0);
  assert.match(`${cli.stdout}${cli.stderr}`, /plano de P não encontrado/);
});
