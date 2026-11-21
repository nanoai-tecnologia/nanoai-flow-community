import test from 'node:test';
import assert from 'node:assert/strict';
import { toolList, callTool, dispatch, legacyToolList } from '../src/core/mcp.js';
import { SURFACE, resolveSurfaceCall, surfaceStep } from '../src/core/mcp-surface.js';
import { CAPABILITIES, MCP_ONLY_TOOLS } from '../src/core/capabilities.js';
import { flowProject } from './flow-fixture.js';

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

// CA-22 (spec 005): the emitted rules and skill grow by at most 400
// characters. Baselines are the 1.5.0 texts (DEFAULT_RULES and PROJECT_SKILL).
const RULES_1_5 = 2226;
const SKILL_1_5 = 823;

test('CA-22: regras e skill emitidas crescem no máximo 400 caracteres e ensinam next e faixas', async () => {
  const { DEFAULT_RULES } = await import('../src/core/emitters.js');
  assert.ok(DEFAULT_RULES.length - RULES_1_5 <= 400, `regras +${DEFAULT_RULES.length - RULES_1_5}`);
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
