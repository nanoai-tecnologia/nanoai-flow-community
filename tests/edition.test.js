import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectEdition } from '../src/core/edition.js';
import { dispatch, legacyToolList } from '../src/core/mcp.js';
import { main } from '../src/cli/main.js';
import { doctorScore } from '../src/core/doctor.js';
import { createChangeRequest } from '../src/core/scm.js';
import { initProject } from '../src/core/init.js';

const communityRoot = () => mkdtempSync(path.join(os.tmpdir(), 'nano-ed-'));
function enterpriseRoot() {
  const r = communityRoot();
  mkdirSync(path.join(r, '.nano-pro'), { recursive: true });
  writeFileSync(path.join(r, '.nano-pro', 'config.json'), '{}');
  return r;
}

function withEdition(value, fn) {
  const prev = process.env.NANOAI_EDITION;
  if (value === undefined) delete process.env.NANOAI_EDITION;
  else process.env.NANOAI_EDITION = value;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.NANOAI_EDITION;
    else process.env.NANOAI_EDITION = prev;
  }
}

test('detectEdition: community por padrão, enterprise com a config do overlay', () => {
  withEdition(undefined, () => {
    assert.equal(detectEdition(communityRoot()), 'community');
    assert.equal(detectEdition(enterpriseRoot()), 'enterprise');
  });
});

test('detectEdition: NANOAI_EDITION aceita enterprise e o valor antigo professional', () => {
  assert.equal(withEdition('enterprise', () => detectEdition(communityRoot())), 'enterprise');
  assert.equal(withEdition('professional', () => detectEdition(communityRoot())), 'enterprise');
  assert.equal(withEdition('qualquer', () => detectEdition(communityRoot())), 'community');
});

test('MCP tools/list: Community expõe SDD e análise do repositório (ADR 0008)', async () => {
  const { tools } = await dispatch(communityRoot(), { method: 'tools/list' });
  const names = tools.map((t) => t.name);
  assert.ok(names.includes('nano_check'), 'superfície consolidada presente');
  assert.ok(names.includes('nano_files'), 'file-op core presente');
  assert.ok(names.includes('nano_plan'), 'SDD na Community');
  const targets = tools.find((t) => t.name === 'nano_inspect').inputSchema.properties.target.enum;
  for (const target of ['overview', 'trace', 'assess', 'bench', 'onboarding']) assert.ok(targets.includes(target), `${target} deve estar na Community`);
  const aliases = legacyToolList().map((t) => t.name);
  for (const name of ['nano_run_check', 'nano_read_file', 'nano_overview', 'nano_trace', 'nano_assess', 'nano_create_spec', 'nano_create_adr', 'nano_create_work_item', 'nano_bench', 'nano_onboarding']) {
    assert.ok(aliases.includes(name), `${name} deve seguir chamável como alias`);
  }
});

test('MCP tools/list: Enterprise expõe a mesma superfície', async () => {
  const community = (await dispatch(communityRoot(), { method: 'tools/list' })).tools;
  const enterprise = (await dispatch(enterpriseRoot(), { method: 'tools/list' })).tools;
  assert.deepEqual(enterprise, community);
});

test('MCP tools/call: Community executa tool de análise', async () => {
  const root = communityRoot();
  await initProject(root, {});
  const res = await dispatch(root, { method: 'tools/call', params: { name: 'nano_overview', arguments: {} } });
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
});

test('doctor: Community entrega maturidade completa', async () => {
  const root = communityRoot();
  await initProject(root, {});
  const full = await doctorScore(root, {});
  assert.equal(typeof full.score, 'number');
  assert.equal(typeof full.levelName, 'string');
  assert.equal(full.mode, undefined, 'não existe mais modo básico');
});

test('CLI: Community executa comando de análise sem aviso de edição', async () => {
  const root = communityRoot();
  await initProject(root, {});
  const prevCwd = process.cwd();
  const prevExit = process.exitCode;
  const errs = [];
  const origErr = console.error;
  const origLog = console.log;
  console.error = (m) => errs.push(String(m));
  console.log = () => {};
  let exit;
  try {
    process.chdir(root);
    await withEdition(undefined, () => main(['overview', '--json']));
    exit = process.exitCode;
  } finally {
    process.chdir(prevCwd);
    console.error = origErr;
    console.log = origLog;
    process.exitCode = prevExit;
  }
  assert.notEqual(exit, 2);
  assert.ok(!errs.join('\n').includes('Enterprise'), errs.join('\n'));
});

test('change request remoto: Community registra local e avisa que é Enterprise', async () => {
  const root = communityRoot();
  const cr = await withEdition(undefined, () => createChangeRequest(root, 'github', { title: 't', from: 'a', to: 'b' }));
  assert.equal(cr.status, 'open');
  assert.equal(cr.providerFallback, 'github');
  assert.match(cr.file, /change-requests/);
  assert.match(cr.notice, /Enterprise/);
});

test('change request local: Community não recebe aviso', async () => {
  const cr = await withEdition(undefined, () => createChangeRequest(communityRoot(), 'local', { title: 't', from: 'a', to: 'b' }));
  assert.equal(cr.notice, undefined);
});
