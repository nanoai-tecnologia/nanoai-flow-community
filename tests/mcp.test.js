import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyToolList as toolList, callTool } from '../src/core/mcp.js';

test('aliases legados: 42 tools com descrição e schema úteis (uma minor)', () => {
  const tools = toolList();
  assert.equal(tools.length, 42);
  for (const tool of tools) {
    assert.ok(tool.description.length > 30, `${tool.name}: descrição curta demais`);
    assert.ok(tool.description.length < 1024, `${tool.name}: descrição perto do truncamento de clients MCP`);
    assert.ok(!tool.description.startsWith('Nano Kernel tool:'), `${tool.name}: descrição genérica`);
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(tool.inputSchema.properties, `${tool.name}: sem properties no schema`);
    assert.ok(Array.isArray(tool.inputSchema.required), `${tool.name}: sem required no schema`);
  }
});

test('tools com parâmetros obrigatórios declaram required', () => {
  const byName = Object.fromEntries(toolList().map((tool) => [tool.name, tool]));
  assert.deepEqual(byName['nano_run_command'].inputSchema.required, ['name']);
  assert.deepEqual(byName['nano_read_file'].inputSchema.required, ['path']);
  assert.deepEqual(byName['nano_create_change_request'].inputSchema.required, ['title', 'from', 'to']);
});

test('callTool rejeita tool desconhecida', async () => {
  await assert.rejects(() => callTool('.', 'nano.nao_existe'), /Unknown tool/);
});

test('callTool exige argumentos obrigatórios', async () => {
  await assert.rejects(() => callTool('.', 'nano.run_command', {}), /obrigat/);
  await assert.rejects(() => callTool('.', 'nano.read_file', {}), /obrigat/);
});
