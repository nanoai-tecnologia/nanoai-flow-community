import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { toolList, callTool, dispatch, legacyToolList } from '../src/core/mcp.js';
import { SURFACE, resolveSurfaceCall, surfaceStep } from '../src/core/mcp-surface.js';
import { CAPABILITIES, MCP_ONLY_TOOLS } from '../src/core/capabilities.js';
import { flowProject, readyIssue, put } from './flow-fixture.js';
import { logOverride } from '../src/core/overrides.js';
import { initProject } from '../src/core/init.js';

// CA-33: ~8 high-level tools, enum arguments, aliases of the old tools for one
// minor; no forced grammar (RF-30).

test('CA-33: tools/list tem 8 tools de alto nível com argumento em enum curto', () => {
  const tools = toolList();
  assert.deepEqual(tools.map((tool) => tool.name), SURFACE.map((tool) => tool.name));
  assert.equal(tools.length, 8);
  for (const tool of tools) {
    const surface = SURFACE.find((item) => item.name === tool.name);
    if (surface.param) assert.deepEqual(tool.inputSchema.properties[surface.param].enum, Object.keys(surface.actions));
    assert.ok(tool.description.length <= 260, `${tool.name}: descrição longa`);
    assert.equal(tool.inputSchema.additionalProperties, undefined, 'sem gramática forçada');
  }
});

test('CA-33: tools/list consolidada é menor que a de 1.5.0 com a oferta inteira (13.630 caracteres)', async () => {
  const list = await dispatch('.', { method: 'tools/list' });
  assert.ok(JSON.stringify(list).length < 13630 * 0.65, `${JSON.stringify(list).length}`);
});

test('CA-33: toda tool antiga continua chamável como alias (uma minor)', () => {
  const declared = [...CAPABILITIES.flatMap((capability) => capability.mcp), ...MCP_ONLY_TOOLS];
  const legacy = new Set(legacyToolList().map((tool) => tool.name));
  for (const name of declared) assert.ok(legacy.has(name), `alias ausente: ${name}`);
});

test('chamada consolidada e alias antigo devolvem o mesmo resultado', async () => {
  const root = await flowProject();
  const viaSurface = await callTool(root, 'nano_inspect', { target: 'commands' });
  const viaAlias = await callTool(root, 'nano_list_commands', {});
  assert.deepEqual(viaSurface, viaAlias);
});

test('ação inválida é erro de input listando os valores aceitos', () => {
  assert.throws(() => resolveSurfaceCall('nano_check', { action: 'deploy' }), /check, command, rank/);
  assert.deepEqual(resolveSurfaceCall('nano_receipt', { action: 'stats' }), { legacy: 'nano_generate_receipt', args: { stats: true } });
  assert.equal(resolveSurfaceCall('nano_check', {}).legacy, 'nano_run_check');
});

test('next aponta para a superfície consolidada', async () => {
  assert.deepEqual(surfaceStep({ tool: 'nano_run_check', args: { issue: 'I-1' }, cli: 'x', why: 'y' }).args, { action: 'check', issue: 'I-1' });
  assert.equal(surfaceStep({ tool: null, args: {}, cli: '', why: 'humano' }).tool, null);
  const root = await flowProject();
  const started = await callTool(root, 'nano_start', { issueId: 'ISSUE-1' });
  assert.equal(started.next[0].tool, 'nano_check');
  assert.equal(started.next[0].args.action, 'check');
});

test('edição Community: a tool consolidada expõe a oferta inteira e ação inválida vira isError', async () => {
  const root = await flowProject();
  const overview = await dispatch(root, { method: 'tools/call', params: { name: 'nano_inspect', arguments: { target: 'overview', write: false } } });
  assert.equal(overview.isError, undefined);
  const invalid = await dispatch(root, { method: 'tools/call', params: { name: 'nano_inspect', arguments: { target: 'deploy' } } });
  assert.equal(invalid.isError, true);
  assert.match(invalid.content[0].text, /Aceitos: project/);
});

// Spec 007 C1 (RNF-C1-2): the evolution cycle rides on nano_receipt, no new tool or parameter.
test('CA-C1-13: nano_receipt action evolve faz scan sem issue e verify com issue, dentro do orçamento de bytes', async () => {
  const tools = toolList();
  assert.ok(Buffer.byteLength(JSON.stringify(tools)) <= 8540, `${Buffer.byteLength(JSON.stringify(tools))}`);
  const receipt = tools.find((tool) => tool.name === 'nano_receipt');
  assert.ok(receipt.inputSchema.properties.action.enum.includes('evolve'));
  assert.deepEqual(resolveSurfaceCall('nano_receipt', { action: 'evolve', issue: 'EVO-1' }), { legacy: 'nano_generate_receipt', args: { issue: 'EVO-1', evolve: true } });
  const root = await flowProject();
  const scan = await callTool(root, 'nano_receipt', { action: 'evolve' });
  assert.equal(scan.status, 'passed');
  assert.equal(scan.digest, '.nano/evolution/digest.md');
  assert.deepEqual((await callTool(root, 'nano_generate_receipt', { evolve: true })).gaps.map((gap) => gap.id), scan.gaps.map((gap) => gap.id));
  await assert.rejects(() => callTool(root, 'nano_receipt', { action: 'evolve', issue: 'EVO-nada' }), /não encontrada/);
});

// CA-22 (spec 005): the emitted rules and skill stay within a growth budget
// over the 1.5.0 baselines (DEFAULT_RULES and PROJECT_SKILL). The rules budget
// was raised from 400 to 1000 to fit three shared-core conduct rules: the
// blocked-action rule (ADR 0012 — hand over the exact command or ask to run it,
// never stall), never retry CI blind, and idle time becomes performance work.
// Concise phrasing keeps the overrun tight; the skill budget is unchanged at 400.
const RULES_1_5 = 2226;
const SKILL_1_5 = 823;
const RULES_BUDGET = 1000;

test('CA-22: regras e skill emitidas crescem dentro do orçamento e ensinam next e faixas', async () => {
  const { DEFAULT_RULES } = await import('../src/core/emitters.js');
  assert.ok(DEFAULT_RULES.length - RULES_1_5 <= RULES_BUDGET, `regras +${DEFAULT_RULES.length - RULES_1_5}`);
  assert.match(DEFAULT_RULES, /next\[0\]/);
  assert.match(DEFAULT_RULES, /trivial/);
  const { mkdtemp, readFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { initProject } = await import('../src/core/init.js');
  const root = await mkdtemp(path.join(tmpdir(), 'nano-rules-'));
  await initProject(root, { yes: true });
  const skill = (await readFile(path.join(root, '.nano/model/skills/nano-project-workflow/SKILL.md'), 'utf8')).replace(/\r\n/g, '\n');
  assert.ok(skill.length - SKILL_1_5 <= 400, `skill +${skill.length - SKILL_1_5}`);
});

// Edition over MCP (moved from edition.test.js) and the tier flow over MCP
// (moved from tier.test.js): the unit tests keep the core checks.

const editionRoot = () => mkdtempSync(nodePath.join(os.tmpdir(), 'nano-ed-'));

function enterpriseRoot() {
  const r = editionRoot();
  mkdirSync(nodePath.join(r, '.nano-pro'), { recursive: true });
  writeFileSync(nodePath.join(r, '.nano-pro', 'config.json'), '{}');
  return r;
}

test('MCP tools/list: Community expõe SDD e análise do repositório (ADR 0008)', async () => {
  const { tools } = await dispatch(editionRoot(), { method: 'tools/list' });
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
  const community = (await dispatch(editionRoot(), { method: 'tools/list' })).tools;
  const enterprise = (await dispatch(enterpriseRoot(), { method: 'tools/list' })).tools;
  assert.deepEqual(enterprise, community);
});

test('MCP tools/call: Community executa tool de análise', async () => {
  const root = editionRoot();
  await initProject(root, {});
  const res = await dispatch(root, { method: 'tools/call', params: { name: 'nano_overview', arguments: {} } });
  assert.notEqual(res.isError, true, res.content?.[0]?.text);
});

test('CA-18 (MCP): nano_start sem override mantém a faixa; com override rebaixa', async () => {
  const root = await flowProject();
  const kept = await callTool(root, 'nano_start', { issueId: 'ISSUE-1', tier: 'trivial' });
  assert.equal(kept.tier, 'standard');
  assert.match(kept.tierRefused, /override humano/);
  await logOverride(root, 'mudança de uma linha', { issue: 'ISSUE-1', finding: 'tier:trivial' });
  const lowered = await callTool(root, 'nano_start', { issueId: 'ISSUE-1', tier: 'trivial' });
  assert.equal(lowered.tier, 'trivial');
  await assert.rejects(() => callTool(root, 'nano_start', { issueId: 'ISSUE-1', tier: 'enorme' }), /trivial, standard, complex/);
});

test('CA-15: faixa trivial — check + receipt bastam; start não exige critério nem card', async () => {
  const root = await flowProject({ issue: readyIssue({ labels: ['tier:trivial'], acceptanceCriteria: [], column: 'Backlog' }) });
  const started = await callTool(root, 'nano_start', { issueId: 'ISSUE-1' });
  assert.equal(started.ready, true);
  assert.equal(started.tier, 'trivial');
  assert.equal(started.next[0].tool, 'nano_check');
  const check = await callTool(root, 'nano_run_check', { issue: 'ISSUE-1' });
  assert.equal(check.status, 'passed', JSON.stringify(check.failed));
  assert.equal(check.next[0].tool, 'nano_receipt');
  const receipt = await callTool(root, 'nano_generate_receipt', { issue: 'ISSUE-1' });
  assert.equal(receipt.summary.status, 'passed');
  assert.deepEqual(receipt.next, []);
});

test('CA-15: accept de issue trivial não cobra card/assignee', async () => {
  const root = await flowProject({ issue: readyIssue({ labels: ['tier:trivial'], started: true, assignees: [] }) });
  const report = await callTool(root, 'nano_accept', { issue: 'ISSUE-1' });
  assert.ok(!report.gaps.some((gap) => gap.kind === 'started-without-assignee'), JSON.stringify(report.gaps));
});

test('CA-16 (fluxo): accept mede o diff e devolve next para reentrar na faixa mínima', async () => {
  const root = await flowProject({ issue: readyIssue({ labels: ['tier:trivial'] }) });
  for (const name of ['a', 'b', 'c', 'd']) await put(root, `src/${name}.js`, 'export default 1;\n');
  const report = await callTool(root, 'nano_accept', { issue: 'ISSUE-1' });
  const gap = report.gaps.find((item) => item.kind === 'tier-underdeclared');
  assert.equal(gap.evidence.minimum, 'standard');
  assert.equal(report.next[0].tool, 'nano_start');
  assert.deepEqual(report.next[0].args, { issue: 'ISSUE-1', tier: 'standard' });
});
