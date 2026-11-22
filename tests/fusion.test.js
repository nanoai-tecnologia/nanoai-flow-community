import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initProject } from '../src/core/init.js';
import { emit, detectIdes, readModel } from '../src/core/emitters.js';
import { doctorScore } from '../src/core/doctor.js';
import { sync } from '../src/core/sync.js';
import { watch } from '../src/core/watch.js';
import { runGates } from '../src/core/gates.js';
import { installHooks } from '../src/core/hooks.js';
import { scaffoldRepo } from '../src/core/scaffold.js';
import { gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-fus-'));

async function git(root, args) {
  const result = await gitRun(root, args);
  assert.equal(result.ok, true, result.stderr);
}

async function gitProject() {
  const root = await dir();
  await git(root, ['init', '-b', 'main']);
  await git(root, ['config', 'user.email', 't@t.local']);
  await git(root, ['config', 'user.name', 'T']);
  await initProject(root, {});
  return root;
}

test('init emite somente o contexto portátil por padrão', async () => {
  const root = await gitProject();
  for (const f of ['AGENTS.md', '.agents/skills/nano-project-workflow/SKILL.md', '.nano/model/rules.md']) {
    await readFile(path.join(root, f), 'utf8');
  }
  await assert.rejects(() => readFile(path.join(root, 'CLAUDE.md'), 'utf8'), /ENOENT/);
});

test('emit propaga edição da fonte única para todos os IDEs', async () => {
  const root = await gitProject();
  await writeFile(path.join(root, '.nano/model/rules.md'), '# Custom\n\nMARCADOR_UNICO_123\n');
  const result = await emit(root, { ide: 'all' });
  assert.ok(result.changes.filter((c) => c.action !== 'unchanged').length >= 4);
  for (const f of ['CLAUDE.md', 'AGENTS.md', '.cursor/rules/nano.mdc', '.github/copilot-instructions.md']) {
    assert.match(await readFile(path.join(root, f), 'utf8'), /MARCADOR_UNICO_123/);
  }
});

test('emit dry-run não escreve', async () => {
  const root = await gitProject();
  await emit(root, { ide: 'all' });
  await writeFile(path.join(root, '.nano/model/rules.md'), '# X\n\nDRY_MARK\n');
  const result = await emit(root, { ide: 'all', dryRun: true });
  assert.equal(result.dryRun, true);
  assert.ok(result.changes.some((c) => c.action === 'update'));
  assert.doesNotMatch(await readFile(path.join(root, 'CLAUDE.md'), 'utf8'), /DRY_MARK/);
});

test('detectIdes acha por marcadores e cai em agents', async () => {
  const root = await dir();
  assert.deepEqual(await detectIdes(root), ['agents']);
  await mkdir(path.join(root, '.cursor'), { recursive: true });
  assert.ok((await detectIdes(root)).includes('cursor'));
});

test('emit rejeita IDE inválido', async () => {
  const root = await gitProject();
  await assert.rejects(() => emit(root, { ide: 'emacs' }), /IDE inválido/);
});

test('readModel devolve default sem arquivo', async () => {
  const root = await dir();
  assert.match(await readModel(root), /AI-First/);
});

test('doctorScore: projeto completo chega a 5/5 e 100', async () => {
  const root = await gitProject();
  await installHooks(root);
  await scaffoldRepo(root);
  const score = await doctorScore(root);
  assert.equal(score.level, 5);
  assert.equal(score.score, 100);
  assert.equal(score.missing.length, 0);
});

test('doctorScore: init sem hooks/scaffold aponta lacunas reais', async () => {
  const root = await gitProject();
  const score = await doctorScore(root);
  assert.ok(score.score < 100);
  assert.ok(score.missing.some((m) => m.item === 'pre-commit hook'));
});

test('sync é dry-run por padrão e cria arquivo faltante com --apply', async () => {
  const root = await gitProject();
  const { rm } = await import('node:fs/promises');
  await rm(path.join(root, '.nano/model/rules.md'));
  const dry = await sync(root);
  assert.equal(dry.applied, false);
  assert.ok(dry.created.includes('.nano/model/rules.md'));
  await readFile(path.join(root, '.nano/model/rules.md')).catch(() => null).then((r) => assert.equal(r, null));
  const applied = await sync(root, { apply: true });
  assert.equal(applied.applied, true);
  await readFile(path.join(root, '.nano/model/rules.md'), 'utf8');
});

test('sync não sobrescreve customização sem force', async () => {
  const root = await gitProject();
  await writeFile(path.join(root, '.nano/model/rules.md'), '# CUSTOM MEU\n');
  const result = await sync(root, { apply: true });
  assert.ok(result.custom.includes('.nano/model/rules.md'));
  assert.match(await readFile(path.join(root, '.nano/model/rules.md'), 'utf8'), /CUSTOM MEU/);
});

test('init --dry-run não escreve nada', async () => {
  const root = await dir();
  const result = await initProject(root, { dryRun: true });
  assert.equal(result.dryRun, true);
  const { exists } = await import('../src/core/fs.js');
  assert.equal(await exists(path.join(root, '.nano/project.yml')), false);
});

test('watch roda gates iniciais e emite evento', async () => {
  const root = await gitProject();
  const events = [];
  const watcher = await watch(root, (e) => events.push(e), { debounceMs: 50, check: runGates });
  watcher.close();
  assert.equal(events.length, 1);
  assert.ok(['passed', 'failed'].includes(events[0].status));
});
