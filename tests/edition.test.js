import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectEdition } from '../src/core/edition.js';
import { dispatch } from '../src/core/mcp.js';
import { main } from '../src/cli/main.js';
import { doctorScore } from '../src/core/doctor.js';
import { initProject } from '../src/core/init.js';

const communityRoot = () => mkdtempSync(path.join(os.tmpdir(), 'nano-ed-'));
function proRoot() {
  const r = communityRoot();
  mkdirSync(path.join(r, '.nano-pro'), { recursive: true });
  writeFileSync(path.join(r, '.nano-pro', 'config.json'), '{}');
  return r;
}

test('detectEdition: community por padrão, professional com overlay', () => {
  assert.equal(detectEdition(communityRoot()), 'community');
  assert.equal(detectEdition(proRoot()), 'professional');
});

test('MCP tools/list: Community esconde tools Professional', async () => {
  const { tools } = await dispatch(communityRoot(), { method: 'tools/list' });
  const names = tools.map((t) => t.name);
  assert.ok(names.includes('nano_check'), 'community tool presente');
  assert.ok(names.includes('nano_files'), 'file-op core presente');
  const targets = tools.find((t) => t.name === 'nano_inspect').inputSchema.properties.target.enum;
  assert.ok(!targets.includes('overview'), 'ação Professional deve ficar oculta');
  assert.ok(!targets.includes('trace'), 'ação Professional deve ficar oculta');
  assert.ok(!names.includes('nano_plan'), 'tool só com ações Professional deve ficar oculta');
});

test('MCP tools/list: Professional expõe tudo', async () => {
  const { tools } = await dispatch(proRoot(), { method: 'tools/list' });
  assert.ok(tools.find((t) => t.name === 'nano_inspect').inputSchema.properties.target.enum.includes('overview'));
  assert.ok(tools.map((t) => t.name).includes('nano_plan'));
});

test('MCP tools/call: Community nega tool Professional', async () => {
  const res = await dispatch(communityRoot(), { method: 'tools/call', params: { name: 'nano_overview', arguments: {} } });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /Professional/);
});

test('doctor: Community entrega o modo básico; Professional entrega maturidade', async () => {
  const root = communityRoot();
  await initProject(root, {});
  const basic = await doctorScore(root, { basic: true });
  assert.equal(basic.mode, 'basic');
  assert.equal(basic.total, 6);
  assert.deepEqual(basic.checks.map((c) => c.name), [
    'instalação válida', 'policies presentes', 'hooks instalados',
    'comandos configurados', 'gates aprovados', 'receipt existente'
  ]);
  assert.equal(basic.score, undefined, 'score de maturidade é oferta Professional');
  const full = await doctorScore(root, {});
  assert.equal(typeof full.score, 'number');
  assert.equal(typeof full.levelName, 'string');
});

test('CLI: Community bloqueia comando Professional', async () => {
  const prev = process.exitCode;
  const errs = [];
  const orig = console.error;
  console.error = (m) => errs.push(String(m));
  let exit;
  try { await main(['overview']); exit = process.exitCode; }
  finally { console.error = orig; process.exitCode = prev; }
  assert.equal(exit, 2);
  assert.ok(errs.join('\n').includes('Professional'));
});
