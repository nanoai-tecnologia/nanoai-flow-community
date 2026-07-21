import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installHooks } from '../src/core/hooks.js';
import { violationSignatures, writeBaseline, readBaseline, applyBaseline } from '../src/core/baseline.js';
import { globToRegex, matchesAny, checkScope } from '../src/core/scope.js';
import { createMilestone, createBrief, appendDecision, reviewChangeRequest } from '../src/core/artifacts.js';
import { createChangeRequest } from '../src/core/work-items.js';
import { secretScan } from '../src/core/scan.js';
import { gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-gov-'));

async function gitRepo() {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await gitRun(root, ['config', 'user.email', 't@t.local']);
  await gitRun(root, ['config', 'user.name', 'T']);
  return root;
}

test('installHooks grava pre-commit e pre-push executáveis', async () => {
  const root = await gitRepo();
  const result = await installHooks(root);
  assert.equal(result.installed.length, 2);
  const hook = await readFile(path.join(root, '.git/hooks/pre-commit'), 'utf8');
  assert.match(hook, /nanoctl check/);
  assert.match(hook, /git rev-parse --local-env-vars/);
  const prePush = await readFile(path.join(root, '.git/hooks/pre-push'), 'utf8');
  assert.match(prePush, /git rev-parse --local-env-vars/);
  await stat(path.join(root, '.git/hooks/pre-push'));
});

test('installHooks exige repositório git', async () => {
  const root = await dir();
  await assert.rejects(() => installHooks(root), /repositório git/);
});

test('globToRegex e matchesAny cobrem ** e *', () => {
  assert.equal(globToRegex('apps/api/**').test('apps/api/src/x.js'), true);
  assert.equal(globToRegex('apps/web/**').test('apps/api/src/x.js'), false);
  assert.equal(matchesAny('packages/ui/button.tsx', ['packages/**']), true);
  assert.equal(matchesAny('tests/a.test.js', ['src/**']), false);
});

test('baseline suprime violação conhecida e barra nova', async () => {
  const root = await dir();
  const before = [{ name: 'function:src/a.js:5', status: 'failed', message: '25 linhas' }];
  await writeBaseline(root, violationSignatures(before));
  const baseline = await readBaseline(root);
  const applied = applyBaseline(before, baseline);
  assert.equal(applied[0].status, 'passed');
  assert.equal(applied[0].baselined, true);
  const withNew = [...before, { name: 'function:src/b.js:9', status: 'failed' }];
  const appliedNew = applyBaseline(withNew, baseline);
  assert.equal(appliedNew.find((c) => c.name.includes('b.js')).status, 'failed');
});

test('baseline suprime findings de scan por assinatura', async () => {
  const root = await dir();
  const aws = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  await writeFile(path.join(root, 'legacy.js'), `const k='${aws}';\n`);
  const scan = await secretScan(root);
  assert.equal(scan.status, 'failed');
  await writeBaseline(root, violationSignatures([scan]));
  const applied = applyBaseline([scan], await readBaseline(root));
  assert.equal(applied[0].status, 'passed');
  assert.equal(applied[0].baselined, 1);
});

test('checkScope reprova arquivo fora do escopo do papel', async () => {
  const root = await gitRepo();
  await mkdir(path.join(root, '.nano/agents'), { recursive: true });
  await writeFile(path.join(root, '.nano/agents/dev-backend.yml'), 'role: dev-backend\nallowed_paths:\n  - apps/api/**\nforbidden_paths:\n  - apps/web/**\n');
  await mkdir(path.join(root, 'apps/web'), { recursive: true });
  await writeFile(path.join(root, 'apps/web/page.tsx'), 'export default 1;\n');
  await gitRun(root, ['add', '.']);
  const result = await checkScope(root, 'dev-backend');
  assert.equal(result.status, 'failed');
  assert.ok(result.violations.some((v) => v.file.includes('web')));
});

test('createMilestone numera M1, M2 com DoD', async () => {
  const root = await dir();
  const m1 = await createMilestone(root, 'Clientes e receitas');
  assert.equal(m1.id, 'M1');
  const m2 = await createMilestone(root, 'Vendas');
  assert.equal(m2.id, 'M2');
  const text = await readFile(m1.file, 'utf8');
  assert.match(text, /DoD do milestone/);
});

test('createBrief cria uma vez e não sobrescreve', async () => {
  const root = await dir();
  assert.equal((await createBrief(root, 'Ótica')).created, true);
  assert.equal((await createBrief(root, 'Ótica')).created, false);
});

test('appendDecision acumula entradas no decision-log', async () => {
  const root = await dir();
  await appendDecision(root, 'Adiar Pact Broker para fase 2');
  await appendDecision(root, 'Usar npm audit no gate');
  const log = await readFile(path.join(root, 'docs/decision-log.md'), 'utf8');
  assert.match(log, /Decision Log/);
  assert.match(log, /Pact Broker/);
  assert.match(log, /npm audit/);
});

test('reviewChangeRequest impede merge sem aprovação', async () => {
  const root = await dir();
  const cr = await createChangeRequest(root, { title: 't', from: 'a', to: 'b' });
  await reviewChangeRequest(root, cr.id, 'in_review');
  await assert.rejects(() => reviewChangeRequest(root, cr.id, 'merged'), /aprovação humana/);
  await reviewChangeRequest(root, cr.id, 'approved');
  const merged = await reviewChangeRequest(root, cr.id, 'merged');
  assert.equal(merged.status, 'merged');
  assert.equal(merged.review.length, 3);
});

test('reviewChangeRequest rejeita estado inválido', async () => {
  const root = await dir();
  const cr = await createChangeRequest(root, { title: 't', from: 'a', to: 'b' });
  await assert.rejects(() => reviewChangeRequest(root, cr.id, 'xpto'), /estado inválido/);
});
