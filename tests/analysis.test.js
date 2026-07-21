import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectStacks, primaryStack, stackEntryPoints } from '../src/core/stacks.js';
import { overview } from '../src/core/overview.js';
import { assess } from '../src/core/assess.js';
import { onboardingScore, toolCoverage } from '../src/core/onboarding.js';
import { renderProtocol } from '../src/core/protocol.js';
import { initProject } from '../src/core/init.js';
import { installHooks } from '../src/core/hooks.js';
import { scaffoldRepo } from '../src/core/scaffold.js';
import { gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-an-'));

test('detectStacks: laravel supera php-composer e node (supersedes)', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'composer.json'), '{"require":{"laravel/framework":"^11"}}');
  await writeFile(path.join(root, 'package.json'), '{"name":"x"}');
  await writeFile(path.join(root, 'artisan'), '#!/usr/bin/env php\n');
  const ids = (await detectStacks(root)).map((s) => s.id);
  assert.ok(ids.includes('laravel'));
  assert.ok(!ids.includes('php-composer'));
  assert.ok(!ids.includes('node'));
});

test('detectStacks: cakephp não é confundido com laravel', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'composer.json'), '{"require":{"cakephp/cakephp":"^5"}}');
  const ids = (await detectStacks(root)).map((s) => s.id);
  assert.ok(ids.includes('cakephp'));
  assert.ok(!ids.includes('laravel'));
});

test('detectStacks: nunca retorna vazio — fallback generic', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'main.zig'), 'pub fn main() void {}\n');
  const stacks = await detectStacks(root);
  assert.equal(stacks.length, 1);
  assert.equal(stacks[0].id, 'generic');
});

test('detectStacks: poliglota mantém múltiplas stacks', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'go.mod'), 'module x\n');
  await writeFile(path.join(root, 'pyproject.toml'), '[project]\nname="x"\n');
  const ids = (await detectStacks(root)).map((s) => s.id);
  assert.ok(ids.includes('go'));
  assert.ok(ids.includes('python'));
});

test('detectStacks: spring/django/fastapi via fileContains', async () => {
  const spring = await dir();
  await writeFile(path.join(spring, 'pom.xml'), '<project><artifactId>spring-boot-starter</artifactId></project>');
  assert.equal((await primaryStack(spring)).id, 'spring');
  const django = await dir();
  await writeFile(path.join(django, 'manage.py'), '#django\n');
  await writeFile(path.join(django, 'requirements.txt'), 'Django==5.0\n');
  assert.equal((await primaryStack(django)).id, 'django');
  const fastapi = await dir();
  await writeFile(path.join(fastapi, 'requirements.txt'), 'fastapi\nuvicorn\n');
  assert.equal((await primaryStack(fastapi)).id, 'fastapi');
});

test('detectStacks: custom stack via .nano/stacks.json vence por prioridade', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'stacks.json'), JSON.stringify([{ id: 'minha-stack', priority: 99, detect: { file: 'meu-marcador.txt' } }]));
  await writeFile(path.join(root, 'meu-marcador.txt'), 'x\n');
  assert.equal((await primaryStack(root)).id, 'minha-stack');
});

test('stackEntryPoints só lista arquivos que existem', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'go.mod'), 'module x\n');
  await writeFile(path.join(root, 'main.go'), 'package main\n');
  const entries = await stackEntryPoints(root);
  assert.deepEqual(entries.map((e) => e.file).sort(), ['go.mod', 'main.go']);
});

test('overview gera OVERVIEW.md com resumo, tree e stamp', async () => {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await writeFile(path.join(root, 'package.json'), '{"scripts":{"test":"node --test"}}');
  const report = await overview(root);
  const md = await readFile(path.join(root, 'OVERVIEW.md'), 'utf8');
  assert.match(md, /## Resumo/);
  assert.match(md, /## Estrutura/);
  assert.ok(report.stacks.includes('node'));
  assert.ok(report.scripts.includes('test'));
});

test('overview --deep anexa protocolo de camada 2', async () => {
  const root = await dir();
  await overview(root, { deep: true });
  const md = await readFile(path.join(root, 'OVERVIEW.md'), 'utf8');
  assert.match(md, /Protocolo para o agent host/);
});

test('assess em projeto vazio: blocker de bootstrap com fix', async () => {
  const root = await dir();
  const report = await assess(root);
  assert.ok(report.bySeverity.blocker >= 1);
  const md = await readFile(path.join(root, 'MIGRATION.md'), 'utf8');
  assert.match(md, /BLOCKER/);
  assert.match(md, /nanoctl init --yes/);
});

test('assess em projeto completo: zero itens', async () => {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await initProject(root, {});
  await installHooks(root);
  await scaffoldRepo(root);
  const report = await assess(root, { write: false });
  assert.equal(report.total, 0);
  assert.equal(report.score, 100);
});

test('onboardingScore: projeto completo ≥ 90 e targets configurados cobertos', async () => {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await initProject(root, {});
  await installHooks(root);
  await scaffoldRepo(root);
  await overview(root);
  const { onboardingGuide } = await import('../src/core/onboarding-guide.js');
  await onboardingGuide(root);
  const result = await onboardingScore(root);
  assert.ok(result.score >= 90, `score ${result.score}`);
  assert.equal(result.toolCoverage.covered, 1);
  assert.equal(result.toolCoverage.required, 1);
});

test('onboardingScore: projeto cru pontua baixo', async () => {
  const root = await dir();
  const result = await onboardingScore(root);
  assert.ok(result.score < 30, `score ${result.score}`);
});

test('toolCoverage aponta qual IDE falta', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'agents:\n  targets:\n    - claude\n    - cursor\n');
  await writeFile(path.join(root, 'CLAUDE.md'), '# x\n');
  const coverage = await toolCoverage(root);
  assert.equal(coverage.covered, 1);
  const missing = coverage.perTool.filter((t) => !t.present).map((t) => t.ide);
  assert.deepEqual(missing, ['cursor']);
});

test('renderProtocol: kinds válidos e inválido', () => {
  assert.match(renderProtocol('overview'), /camada 2/);
  assert.match(renderProtocol('assess'), /MIGRATION/);
  assert.equal(renderProtocol('nada'), '');
});
