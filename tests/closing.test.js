import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { merge3, writeBase, readBase } from '../src/core/merge3.js';
import { sync } from '../src/core/sync.js';
import { emit, customEmitters } from '../src/core/emitters.js';
import { bench } from '../src/core/bench.js';
import { initProject } from '../src/core/init.js';
import { gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-cl-'));

async function gitProject() {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await initProject(root, {});
  return root;
}

test('merge3: mudanças em linhas distintas mesclam; mesma linha conflita', async () => {
  const base = 'linha1\nlinha2\nlinha3\n';
  const ok = await merge3('MUDEI-A\nlinha2\nlinha3\n', base, 'linha1\nlinha2\nMUDEI-B\n');
  assert.equal(ok.merged, true);
  assert.match(ok.content, /MUDEI-A/);
  assert.match(ok.content, /MUDEI-B/);
  const conflict = await merge3('X\nlinha2\n', base.slice(0, 14), 'Y\nlinha2\n');
  assert.equal(conflict.merged, false);
});

test('init grava base snapshots para o 3-way', async () => {
  const root = await gitProject();
  const base = await readBase(root, '.nano/model/rules.md');
  assert.ok(base && base.length > 0);
});

test('sync 3-way: kernel muda + usuário muda em pontos distintos → merge', async () => {
  const root = await gitProject();
  const file = path.join(root, 'squad/dod.md');
  const current = (await readFile(file, 'utf8')) + '\n- [ ] Meu critério custom\n';
  await writeFile(file, current);
  await writeBase(root, 'squad/dod.md', (await readBase(root, 'squad/dod.md')).replace('- [ ] Lint e typecheck passaram\n', ''));
  const report = await sync(root, { apply: true });
  assert.ok(report.merged.includes('squad/dod.md'), JSON.stringify(report));
  const after = await readFile(file, 'utf8');
  assert.match(after, /Meu critério custom/);
  assert.match(after, /Lint e typecheck passaram/);
});

test('sync 3-way: só usuário mudou → custom intacto; só kernel → update', async () => {
  const root = await gitProject();
  const file = path.join(root, 'squad/workflow.md');
  await writeFile(file, '# Workflow meu\n');
  const untouched = path.join(root, 'squad/dod.md');
  await writeBase(root, 'squad/dod.md', 'versao antiga do kernel\n');
  await writeFile(untouched, 'versao antiga do kernel\n');
  const report = await sync(root, { apply: true });
  assert.ok(report.custom.includes('squad/workflow.md'));
  assert.ok(report.updated.includes('squad/dod.md'));
  assert.match(await readFile(file, 'utf8'), /Workflow meu/);
  assert.match(await readFile(untouched, 'utf8'), /Definition of Done/);
});

test('sync 3-way: conflito real não escreve e é reportado', async () => {
  const root = await gitProject();
  const rel = 'squad/dod.md';
  const file = path.join(root, rel);
  await writeBase(root, rel, '# DoD\nlinha unica\n');
  await writeFile(file, '# DoD\nMUDANCA DO USUARIO\n');
  const report = await sync(root, { apply: true });
  assert.ok(report.conflicts.includes(rel), JSON.stringify(report));
  assert.match(await readFile(file, 'utf8'), /MUDANCA DO USUARIO/);
});

test('emitter custom via .nano/emitters.json — ferramenta nova sem tocar no kernel', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano/emitters.json'), JSON.stringify([{ id: 'aider', file: '.aider.conf.md' }]));
  assert.ok((await customEmitters(root)).aider);
  const result = await emit(root, { ide: 'all' });
  assert.ok(result.changes.some((c) => c.file === '.aider.conf.md'));
  assert.match(await readFile(path.join(root, '.aider.conf.md'), 'utf8'), /AI-First/);
  const only = await emit(root, { ide: 'aider' });
  assert.equal(only.changes.length, 1);
});

test('bench tasks custom via .nano/bench-tasks.json', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano/bench-tasks.json'), JSON.stringify([{ id: 'minha-task', stacks: ['*'], title: 'Task da empresa', prompt: 'Faça X do nosso jeito.', rubric: ['seguiu o padrão interno'] }]));
  const report = await bench(root);
  const md = await readFile(path.join(root, 'BENCH.md'), 'utf8');
  assert.match(md, /minha-task/);
  assert.ok(report.tasks >= 6);
});
