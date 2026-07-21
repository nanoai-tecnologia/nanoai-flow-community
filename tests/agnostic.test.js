import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { observability } from '../src/core/observability.js';
import { neutralityGate } from '../src/core/neutrality.js';
import { detectIdes } from '../src/core/emitters.js';
import { initProject } from '../src/core/init.js';
import { toolCoverage } from '../src/core/onboarding.js';

const temporary = () => mkdtemp(path.join(tmpdir(), 'nano-agnostic-'));

async function nanoFile(root, name, content) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', name), content);
}

test('identidade canônica é nano-flow e não exige namespace externo', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  assert.equal(pkg.name, '@nanoai-tecnologia/nano-flow');
  assert.ok(pkg.bin.nanoctl);
  assert.ok(pkg.bin['nano-flow']);
  assert.match(readme, /100% agnóstico/);
});

test('auto-detecção e init usam somente o contexto portátil agents', async () => {
  const root = await temporary();
  assert.deepEqual(await detectIdes(root), ['agents']);
  await mkdir(path.join(root, '.github'));
  assert.deepEqual(await detectIdes(root), ['agents'], 'diretório de SCM não implica adapter de agent host');
  await initProject(root, { type: 'library' });
  assert.match(await readFile(path.join(root, 'AGENTS.md'), 'utf8'), /nano_run_check/);
  assert.match(await readFile(path.join(root, '.agents', 'skills', 'nano-project-workflow', 'SKILL.md'), 'utf8'), /nano-project-workflow/);
  await assert.rejects(() => readFile(path.join(root, 'CLAUDE.md'), 'utf8'), /ENOENT/);
});

test('tool coverage mede somente targets escolhidos pelo projeto', async () => {
  const root = await temporary();
  await nanoFile(root, 'project.yml', 'agents:\n  targets:\n    - agents\n');
  await writeFile(path.join(root, 'AGENTS.md'), '# contexto\n');
  const coverage = await toolCoverage(root);
  assert.equal(coverage.required, 1);
  assert.equal(coverage.covered, 1);
  assert.equal(coverage.fraction, 1);
  assert.deepEqual(coverage.perTool.map((item) => item.ide), ['agents']);
});

test('observabilidade ausente ou não aplicável sem justificativa falha', async () => {
  const root = await temporary();
  assert.equal((await observability(root)).status, 'failed');
  await nanoFile(root, 'observability.yml', 'schema_version: 1.0\nrequired: false\nreason: \n');
  const invalid = await observability(root);
  assert.equal(invalid.status, 'failed');
  assert.ok(invalid.findings.some((finding) => finding.code === 'reason-required'));
});

test('observabilidade não aplicável exige decisão explícita', async () => {
  const root = await temporary();
  await nanoFile(root, 'observability.yml', 'schema_version: 1.0\nrequired: false\nreason: Biblioteca sem processo de runtime.\n');
  const report = await observability(root);
  assert.equal(report.status, 'not-applicable');
  assert.equal(report.applicable, false);
});

test('observabilidade aplicável valida contrato e executa command_ref catalogado', async () => {
  const root = await temporary();
  await mkdir(path.join(root, 'docs', 'operations'), { recursive: true });
  await writeFile(path.join(root, 'docs', 'operations', 'observability.md'), '# Operação\n');
  await nanoFile(root, 'commands.yml', 'commands:\n  verify-observability:\n    command: node -e "console.log(42)"\n    safe: true\n');
  await nanoFile(root, 'observability.yml', [
    'schema_version: 1.0',
    'required: true',
    'owner: platform-team',
    'signals:',
    '  - health',
    '  - logs',
    'verification:',
    '  command_ref: verify-observability',
    'runbooks:',
    '  - docs/operations/observability.md',
    ''
  ].join('\n'));
  const report = await observability(root, { run: true });
  assert.equal(report.status, 'passed');
  assert.equal(report.evidence.command, 'verify-observability');
  assert.equal(report.evidence.ok, true);
});

test('neutrality gate detecta vínculo configurado e passa após remoção', async () => {
  const root = await temporary();
  await writeFile(path.join(root, 'README.md'), 'pacote @empresa/produto\n');
  await nanoFile(root, 'neutrality.yml', [
    'schema_version: 1.0',
    'enforce: true',
    'scan_paths:',
    '  - README.md',
    'forbidden_terms:',
    '  - @empresa/',
    ''
  ].join('\n'));
  const failed = await neutralityGate(root);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.findings[0].file, 'README.md');
  await writeFile(path.join(root, 'README.md'), 'pacote independente\n');
  assert.equal((await neutralityGate(root)).status, 'passed');
});
