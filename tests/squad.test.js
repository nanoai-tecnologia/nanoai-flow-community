import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSpec, listSpecs, specExists } from '../src/core/specs.js';
import { createAdr } from '../src/core/adr.js';
import { createWorkItem } from '../src/core/work-items.js';
import { secretScan, debugScan } from '../src/core/scan.js';
import { contractsGate, specLinkGate, agentsGate } from '../src/core/governance.js';
import { validBranchName, createWorktree, gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-squad-'));

async function git(root, args) {
  const result = await gitRun(root, args);
  assert.equal(result.ok, true, result.stderr);
}

test('createSpec gera pasta NNN-slug com oito artefatos SDD e ExecPlan', async () => {
  const root = await dir();
  const spec = await createSpec(root, 'Autenticação de Usuários');
  assert.equal(spec.id, '001-autenticacao-de-usuarios');
  assert.equal(spec.files.length, 8);
  const dod = await readFile(path.join(spec.dir, 'dod.md'), 'utf8');
  assert.match(dod, /Definition of Done/);
  const plan = await readFile(path.join(spec.dir, 'execution-plan.md'), 'utf8');
  assert.match(plan, /Documento vivo/);
  const next = await createSpec(root, 'Clientes');
  assert.equal(next.id, '002-clientes');
  assert.deepEqual(await listSpecs(root), ['001-autenticacao-de-usuarios', '002-clientes']);
});

test('createAdr numera sequencialmente com template completo', async () => {
  const root = await dir();
  const adr = await createAdr(root, 'Usar OpenAPI como contrato');
  assert.match(adr.file, /0001-usar-openapi-como-contrato\.md$/);
  const text = await readFile(adr.file, 'utf8');
  assert.match(text, /## Contexto/);
  assert.match(text, /## Alternativas rejeitadas/);
  const second = await createAdr(root, 'Outra decisão');
  assert.match(second.file, /0002-/);
});

test('createWorkItem valida spec e gera modelo obrigatório', async () => {
  const root = await dir();
  await assert.rejects(() => createWorkItem(root, 'API clientes', { spec: '999-nope' }), /spec não encontrada/);
  await createSpec(root, 'clientes');
  const item = await createWorkItem(root, 'API clientes', { spec: '001-clientes', milestone: 'M2' });
  const text = await readFile(item.file, 'utf8');
  assert.match(text, /Spec: 001-clientes/);
  assert.match(text, /Milestone: M2/);
  assert.match(text, /## Arquivos permitidos/);
  assert.match(text, /## DoD/);
});

test('secretScan detecta chave AWS e chave privada', async () => {
  const root = await dir();
  const fakeAws = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  const fakeKey = '-----BEGIN RSA ' + 'PRIVATE' + ' KEY-----';
  await writeFile(path.join(root, 'config.js'), `const key = '${fakeAws}';\n`);
  await writeFile(path.join(root, 'deploy.md'), `${fakeKey}\n`);
  const result = await secretScan(root);
  assert.equal(result.status, 'failed');
  assert.equal(result.findings.length, 2);
});

test('secretScan passa em projeto limpo', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'app.js'), 'export const soma = (a, b) => a + b;\n');
  assert.equal((await secretScan(root)).status, 'passed');
});

test('debugScan detecta debugger e eval', async () => {
  const root = await dir();
  const dbg = 'debug' + 'ger;';
  const evil = 'ev' + 'al("1+1");';
  await writeFile(path.join(root, 'bad.js'), `${dbg}\nconst x = ${evil}\n`);
  const result = await debugScan(root);
  assert.equal(result.status, 'failed');
  assert.equal(result.findings.length, 2);
});

test('contractsGate valida openapi real e reprova inválido', async () => {
  const root = await dir();
  await mkdir(path.join(root, 'contracts/openapi'), { recursive: true });
  await writeFile(path.join(root, 'contracts/openapi/api.json'), JSON.stringify({ openapi: '3.0.0', paths: { '/health': {} } }));
  assert.equal((await contractsGate(root)).status, 'passed');
  await writeFile(path.join(root, 'contracts/openapi/quebrado.json'), '{ sem paths nem openapi }');
  assert.equal((await contractsGate(root)).status, 'failed');
});

test('specLinkGate reprova work item aberto sem spec', async () => {
  const root = await dir();
  const policy = { rules: { require_spec_link: { enabled: true } } };
  await createWorkItem(root, 'sem spec');
  assert.equal((await specLinkGate(root, policy)).status, 'failed');
  await createSpec(root, 'auth');
  await createWorkItem(root, 'com spec', { spec: '001-auth' });
  const result = await specLinkGate(root, policy);
  assert.equal(result.findings.length, 1);
});

test('agentsGate valida role e allowed_paths', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano/agents'), { recursive: true });
  await writeFile(path.join(root, '.nano/agents/ok.yml'), 'role: dev\nallowed_paths:\n  - src/**\n');
  assert.equal((await agentsGate(root)).status, 'passed');
  await writeFile(path.join(root, '.nano/agents/ruim.yml'), 'description: sem role\n');
  assert.equal((await agentsGate(root)).status, 'failed');
});

test('validBranchName segue convenção do squad', () => {
  assert.equal(validBranchName('main'), true);
  assert.equal(validBranchName('feat/1234-api-clientes'), true);
  assert.equal(validBranchName('hotfix/9-estoque'), true);
  assert.equal(validBranchName('develop'), true);
  assert.equal(validBranchName('release/1.9.3'), true, 'gitflow: release/<versão>');
  assert.equal(validBranchName('release/'), false);
  assert.equal(validBranchName('minha-branch-solta'), false);
  assert.equal(validBranchName('feat/SemSlug'), false);
});

test('createWorktree cria branch e worktree reais via git', async () => {
  const root = await dir();
  await git(root, ['init', '-b', 'main']);
  await git(root, ['config', 'user.email', 'test@test.local']);
  await git(root, ['config', 'user.name', 'Test']);
  await writeFile(path.join(root, 'README.md'), '# t\n');
  await git(root, ['add', '.']);
  await git(root, ['commit', '-m', 'init']);
  const wt = await createWorktree(root, 'feat', '1234', 'API Clientes');
  assert.equal(wt.branch, 'feat/1234-api-clientes');
  assert.equal(wt.locked, true);
  assert.equal(wt.lockReason, 'nano issue 1234');
  assert.deepEqual(wt.isolation.isolated, ['working-tree', 'index', 'HEAD']);
  assert.match(wt.isolation.external, /not-isolated/);
  const branches = await gitRun(root, ['branch', '--list', 'feat/1234-api-clientes']);
  assert.match(branches.stdout, /feat\/1234-api-clientes/);
  const worktrees = await gitRun(root, ['worktree', 'list', '--porcelain']);
  assert.match(worktrees.stdout, /locked nano issue 1234/);
  await assert.rejects(() => createWorktree(root, 'estranho', '1', 'x'), /tipo inválido/);
});

test('specExists reflete o filesystem', async () => {
  const root = await dir();
  assert.equal(await specExists(root, '001-auth'), false);
  await createSpec(root, 'auth');
  assert.equal(await specExists(root, '001-auth'), true);
});
