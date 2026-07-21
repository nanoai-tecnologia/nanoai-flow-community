import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCheck } from '../src/core/checks.js';
import { writeBaseline, violationSignatures } from '../src/core/baseline.js';
import { scaffoldRepo } from '../src/core/scaffold.js';

async function projectWithProject(root) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(root, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(root, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem processo de runtime.\n');
}

const bigFn = (name) => `function ${name}() {\n${Array.from({ length: 30 }, (_, i) => `  const v${i} = ${i};`).join('\n')}\n}\n`;

test('baseline recalcula summary: violação aceita não derruba static:function-lines', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-int-'));
  await projectWithProject(root);
  await writeFile(path.join(root, 'legacy.js'), bigFn('grande'));

  const before = await runCheck(root, { skipProjectCommands: true });
  assert.equal(before.status, 'failed');
  const summaryBefore = before.checks.find((c) => c.name === 'static:function-lines');
  assert.equal(summaryBefore.status, 'failed');

  await writeBaseline(root, violationSignatures(before.checks));
  const after = await runCheck(root, { skipProjectCommands: true });
  assert.equal(after.status, 'passed');
  const summaryAfter = after.checks.find((c) => c.name === 'static:function-lines');
  assert.equal(summaryAfter.status, 'passed');
});

test('baseline não mascara violação nova', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-int-'));
  await projectWithProject(root);
  await writeFile(path.join(root, 'legacy.js'), bigFn('grande'));
  const before = await runCheck(root, { skipProjectCommands: true });
  await writeBaseline(root, violationSignatures(before.checks));
  await writeFile(path.join(root, 'novo.js'), bigFn('novaGrande'));
  const after = await runCheck(root, { skipProjectCommands: true });
  assert.equal(after.status, 'failed');
});

test('runCheck com --role reprova arquivo fora do escopo', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-int-'));
  await projectWithProject(root);
  await mkdir(path.join(root, '.nano/agents'), { recursive: true });
  await writeFile(path.join(root, '.nano/agents/dev-backend.yml'), 'role: dev-backend\nallowed_paths:\n  - apps/api/**\nforbidden_paths:\n  - apps/web/**\n');
  const result = await runCheck(root, { skipProjectCommands: true, role: 'dev-backend' });
  const scope = result.checks.find((c) => c.name === 'agents:scope:dev-backend');
  assert.ok(scope);
});

test('scaffoldRepo cria estrutura do Apêndice A idempotente', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-scaf-'));
  const first = await scaffoldRepo(root);
  assert.ok(first.created.includes('Makefile'));
  await stat(path.join(root, 'apps/api/README.md'));
  await stat(path.join(root, 'packages/contracts/README.md'));
  const workflow = await readFile(path.join(root, 'squad/workflow.md'), 'utf8');
  assert.match(workflow, /Merge humano/);
  const second = await scaffoldRepo(root);
  assert.equal(second.created.length, 0);
});
