import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectEdition } from '../src/core/edition.js';
import { doctorScore } from '../src/core/doctor.js';
import { createChangeRequest } from '../src/core/scm.js';
import { initProject } from '../src/core/init.js';
import { CAPABILITIES, MCP_ONLY_TOOLS, offeringForTool, offeringForCli } from '../src/core/capabilities.js';
import { overview } from '../src/core/overview.js';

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

// Core side of the edition gate; tools/list, tools/call and the CLI over the
// real transports live in mcp-surface.test.js and parity.test.js.

test('oferta (core): Community oferece SDD, análise e file-ops nas tools (ADR 0008)', () => {
  for (const name of ['nano_run_check', 'nano_read_file', 'nano_overview', 'nano_trace', 'nano_assess', 'nano_create_spec', 'nano_create_adr', 'nano_create_work_item', 'nano_bench', 'nano_onboarding']) {
    assert.equal(offeringForTool(name), 'COMMUNITY', `${name} deve estar na Community`);
  }
});

test('oferta (core): Enterprise não muda a superfície, toda tool declarada é Community', () => {
  const declared = [...CAPABILITIES.flatMap((capability) => capability.mcp), ...MCP_ONLY_TOOLS];
  assert.deepEqual(declared.filter((name) => offeringForTool(name) !== 'COMMUNITY'), []);
});

test('oferta (core): comandos de análise da CLI são Community', () => {
  for (const cmd of ['overview', 'assess', 'trace', 'bench', 'onboarding']) assert.equal(offeringForCli(cmd), 'COMMUNITY', cmd);
});

test('Community executa análise do repositório direto no core', async () => {
  const root = communityRoot();
  await initProject(root, {});
  const data = await withEdition(undefined, () => overview(root, { write: false }));
  assert.equal(withEdition(undefined, () => detectEdition(root)), 'community');
  assert.ok(data && typeof data === 'object');
});

test('doctor: Community entrega maturidade completa', async () => {
  const root = communityRoot();
  await initProject(root, {});
  const full = await doctorScore(root, {});
  assert.equal(typeof full.score, 'number');
  assert.equal(typeof full.levelName, 'string');
  assert.equal(full.mode, undefined, 'não existe mais modo básico');
});

test('change request remoto na Community: sem repositório/credencial registra local e diz o que habilita', async () => {
  const root = communityRoot();
  const cr = await withEdition(undefined, () => createChangeRequest(root, 'github', { title: 't', from: 'a', to: 'b' }, { remote: null, env: {} }));
  assert.equal(cr.status, 'open');
  assert.equal(cr.providerFallback, 'github');
  assert.match(cr.file, /change-requests/);
  assert.doesNotMatch(cr.notice, /Enterprise/);
  assert.match(cr.notice, /registrado localmente/);
});

test('change request local: Community não recebe aviso', async () => {
  const cr = await withEdition(undefined, () => createChangeRequest(communityRoot(), 'local', { title: 't', from: 'a', to: 'b' }));
  assert.equal(cr.notice, undefined);
});
