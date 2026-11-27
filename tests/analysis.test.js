import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectStacks, primaryStack, stackEntryPoints } from '../src/core/stacks.js';
import { STACK_DEFS } from '../src/core/stack-defs.js';
import { installPack } from './pack-fixture.js';
import { overview } from '../src/core/overview.js';
import { assess } from '../src/core/assess.js';
import { onboardingScore, toolCoverage } from '../src/core/onboarding.js';
import { renderProtocol } from '../src/core/protocol.js';
import { initProject } from '../src/core/init.js';
import { installHooks } from '../src/core/hooks.js';
import { scaffoldRepo } from '../src/core/scaffold.js';
import { gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-an-'));

test('detectStacks: pack instalado supera o runtime e o node (supersedes)', async () => {
  const root = await installPack(await dir());
  await writeFile(path.join(root, 'deps.json'), '{"acme/web":"^1"}');
  await writeFile(path.join(root, 'package.json'), '{"name":"x"}');
  await writeFile(path.join(root, 'acme.config'), 'x\n');
  const ids = (await detectStacks(root)).map((s) => s.id);
  assert.ok(ids.includes('acme-web'));
  assert.ok(!ids.includes('acme-runtime'));
  assert.ok(!ids.includes('node'));
});

test('detectStacks: packs irmãos não se confundem', async () => {
  const root = await installPack(await dir());
  await writeFile(path.join(root, 'deps.json'), '{"acme/api":"^1"}');
  const ids = (await detectStacks(root)).map((s) => s.id);
  assert.ok(ids.includes('acme-api'));
  assert.ok(!ids.includes('acme-web'));
});

test('detectStacks: Community entrega só os packs básicos', async () => {
  assert.deepEqual(STACK_DEFS.map((s) => s.id).sort(), ['generic', 'node', 'python']);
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
  await writeFile(path.join(root, 'package.json'), '{"name":"x"}');
  await writeFile(path.join(root, 'pyproject.toml'), '[project]\nname="x"\n');
  const ids = (await detectStacks(root)).map((s) => s.id);
  assert.ok(ids.includes('node'));
  assert.ok(ids.includes('python'));
});

test('detectStacks: pack casa por fileContains e por file', async () => {
  const byContent = await installPack(await dir());
  await writeFile(path.join(byContent, 'deps.json'), '{"acme/web":"^1"}');
  assert.equal((await primaryStack(byContent)).id, 'acme-web');
  const byFile = await installPack(await dir());
  await writeFile(path.join(byFile, 'deps.json'), '{"outra":"^1"}');
  await writeFile(path.join(byFile, 'acme.config'), 'x\n');
  assert.equal((await primaryStack(byFile)).id, 'acme-web');
  const runtime = await installPack(await dir());
  await writeFile(path.join(runtime, 'deps.json'), '{"outra":"^1"}');
  assert.equal((await primaryStack(runtime)).id, 'acme-runtime');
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
  await writeFile(path.join(root, 'pyproject.toml'), '[project]\nname="x"\n');
  const entries = await stackEntryPoints(root);
  assert.deepEqual(entries.map((e) => e.file).sort(), ['pyproject.toml']);
});

test('overview gera OVERVIEW.md com resumo, tree e stamp', async () => {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await writeFile(path.join(root, 'package.json'), '{"scripts":{"test":"node --test"}}');
  const report = await overview(root, { write: true });
  const md = await readFile(path.join(root, 'OVERVIEW.md'), 'utf8');
  assert.match(md, /## Resumo/);
  assert.match(md, /## Estrutura/);
  assert.ok(report.stacks.includes('node'));
  assert.ok(report.scripts.includes('test'));
});

test('overview é read-only por padrão (nano_overview): só grava com write: true', async () => {
  const root = await dir();
  const report = await overview(root);
  assert.equal(report.file, null);
  await assert.rejects(readFile(path.join(root, 'OVERVIEW.md'), 'utf8'), { code: 'ENOENT' });
  assert.equal((await overview(root, { write: false })).file, null);
});

test('overview deep sem write devolve o protocolo de camada 2 no retorno', async () => {
  const root = await dir();
  const report = await overview(root, { deep: true });
  assert.equal(report.file, null);
  assert.match(report.protocol, /Protocolo para o agent host/);
  assert.match(report.protocol, /senão na sua resposta/);
  assert.equal((await overview(root)).protocol, undefined, 'sem deep não há protocolo');
});

test('overview --deep anexa protocolo de camada 2', async () => {
  const root = await dir();
  await overview(root, { deep: true, write: true });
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
