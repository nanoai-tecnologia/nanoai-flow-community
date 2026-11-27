import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readConfig } from '../src/core/config.js';
import { runGates } from '../src/core/gates.js';
import { createWorkItem } from '../src/core/work-items.js';
import { createChangeRequest, providerCapabilities } from '../src/core/scm.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-cx-'));

async function withProject(root) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(root, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(root, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem processo de runtime.\n');
}

test('readConfig lê .json, .yml e .yaml', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'a.json'), '{"k":1}');
  await writeFile(path.join(root, '.nano', 'b.yaml'), 'k: 2\n');
  assert.equal((await readConfig(root, 'a')).k, 1);
  assert.equal((await readConfig(root, 'b')).k, 2);
  assert.equal(await readConfig(root, 'inexistente'), null);
});

test('catalogGate roda audit e e2e do catálogo quando existem', async () => {
  const root = await dir();
  await withProject(root);
  await writeFile(path.join(root, '.nano', 'commands.yml'), 'commands:\n  audit:\n    command: node -e "process.exit(0)"\n    safe: true\n  e2e:\n    command: node -e "process.exit(1)"\n    safe: true\n');
  const result = await runGates(root, {});
  const audit = result.checks.find((c) => c.name === 'security:dependencies');
  const e2e = result.checks.find((c) => c.name === 'quality:e2e-smoke');
  assert.equal(audit.status, 'passed');
  assert.equal(e2e.status, 'failed');
});

test('coverageGate falha se policy pede coverage sem comando', async () => {
  const root = await dir();
  await withProject(root);
  await mkdir(path.join(root, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'policies', 'quality.yml'), 'rules:\n  min_coverage:\n    enabled: true\n    minimum: 80\n');
  await writeFile(path.join(root, '.nano', 'commands.yml'), 'commands:\n  check:\n    command: node -e "0"\n    safe: true\n');
  const result = await runGates(root, {});
  const cov = result.checks.find((c) => c.name === 'quality:coverage');
  assert.equal(cov.status, 'failed');
  assert.match(cov.message, /não tem comando/);
});

test('createWorkItem aceita assinatura legada com string', async () => {
  const root = await dir();
  const item = await createWorkItem(root, 'legado', 'corpo direto');
  assert.match(item.file, /legado\.md$/);
});

test('createChangeRequest local guarda providerFallback', async () => {
  const root = await dir();
  const cr = await createChangeRequest(root, 'github', { title: 't', from: 'a', to: 'b' }, { remote: null, env: {} });
  assert.equal(cr.providerFallback, 'github');
  assert.equal(cr.status, 'open');
});

test('providerCapabilities remoto habilita pipelines só com credencial', () => {
  assert.equal(providerCapabilities('gitlab', true).pipelines, true);
  assert.equal(providerCapabilities('bitbucket').mode, 'local');
});
