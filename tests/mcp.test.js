import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { legacyToolList as toolList, callTool, dispatch } from '../src/core/mcp.js';
import { flowProject } from './flow-fixture.js';

// 43 with nano_scm_status (remote SCM read, #73), reached as nano_inspect { target: "scm" }.
test('aliases legados: 43 tools com descrição e schema úteis (uma minor)', () => {
  const tools = toolList();
  assert.equal(tools.length, 43);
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

// MCP calls moved here from the unit tests (units, measurement, capacity), so those import only the module they test.

test('callTool inspect_project e list_files funcionam', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-unit-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'commands.yml'), 'commands: {}\n');
  const project = await callTool(dir, 'nano.inspect_project');
  assert.equal(project.hasNano, true);
  const files = await callTool(dir, 'nano.list_files', {});
  assert.ok(files.files.length >= 1);
});

test('callTool write_file e read_file fazem roundtrip', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-io-'));
  const file = path.join(dir, 'nota.txt');
  await callTool(dir, 'nano.write_file', { path: file, content: 'conteúdo' });
  const read = await callTool(dir, 'nano.read_file', { path: file });
  assert.equal(read.content, 'conteúdo');
});

test('tool MCP nano_log_override registra e devolve stats', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-measure-'));
  const result = await callTool(root, 'nano_log_override', { note: 'correção manual do relatório' });
  assert.equal(result.overrides, 1);
  const history = await readFile(path.join(root, '.nano', 'history.jsonl'), 'utf8');
  assert.match(history, /correção manual/);
});

test('inspect --resources: paridade MCP (resources: true) com a CLI de capacity.test.js', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-capacity-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'project:\n  name: cap\n');
  await writeFile(path.join(dir, '.nano', 'commands.yml'), 'commands: {}\n');
  const mcp = await callTool(dir, 'nano_inspect_project', { resources: true });
  assert.ok(mcp.resources.recommend.maxSessions.value >= 1);
  assert.equal(typeof mcp.resources.cpu.busyPct, 'number');
  const plain = await callTool(dir, 'nano_inspect_project', {});
  assert.equal(plain.resources, undefined);
});

// Flow chained over MCP, moved from flow.test.js: next[0] carries the
// consolidated tool names that only the MCP layer maps.

// CA-05: an agent that only chains next[0] from nano_start reaches
// nano_generate_receipt without an out-of-order call. No LLM: the "agent" is
// this loop.
async function followNext(root, first) {
  const trail = [];
  let step = first;
  for (let guard = 0; step && guard < 8; guard += 1) {
    trail.push(step.tool);
    const result = await callTool(root, step.tool, step.args);
    step = result.next?.[0];
    if (step && step.tool === null) throw new Error(`parou em humano: ${step.why}`);
  }
  return trail;
}

// Since M5 `next` points at the consolidated surface.
const ORDER = ['nano_start', 'nano_check', 'nano_accept', 'nano_receipt'];

function assertInOrder(trail) {
  const positions = trail.map((tool) => ORDER.indexOf(tool));
  for (let i = 1; i < positions.length; i += 1) assert.ok(positions[i] >= positions[i - 1], `fora de ordem: ${trail.join(' → ')}`);
  assert.equal(trail.at(-1), 'nano_receipt');
}

test('CA-05: encadear só next[0] vai do start ao receipt sem chamada fora de ordem', async () => {
  const root = await flowProject();
  const trail = await followNext(root, { tool: 'nano_start', args: { issueId: 'ISSUE-1' } });
  assert.deepEqual(trail, ORDER);
});

test('CA-05/CA-24: com require_verification_proof o encadeamento continua em ordem e termina no receipt', async () => {
  const root = await flowProject({ requireProof: true });
  const trail = await followNext(root, { tool: 'nano_run_check', args: { issue: 'ISSUE-1', skipProjectCommands: true } });
  assertInOrder(trail);
  assert.equal(trail[1], 'nano_check', 'check rápido sem prova leva ao check completo');
});

test('CA-01: toda resposta MCP é JSON compacto (sem indentação)', async () => {
  const root = await flowProject();
  for (const [name, args] of [['nano_doctor', {}], ['nano_run_check', { skipProjectCommands: true }], ['nano_start', { issueId: 'ISSUE-1' }], ['nano_list_commands', {}]]) {
    const result = await dispatch(root, { method: 'tools/call', params: { name, arguments: args } });
    const text = result.content[0].text;
    assert.ok(!text.includes('\n'), `${name}: tem quebra de linha`);
    assert.equal(text, JSON.stringify(JSON.parse(text)), `${name}: não está compacto`);
  }
});

test('CA-27: três falhas seguidas do mesmo gate geram a dica de escalonamento', async () => {
  const root = await flowProject();
  const { writeFile } = await import('node:fs/promises');
  // Prints before failing: a silent failure is retried as transient (runner.js).
  await writeFile(`${root}/.nano/commands.yml`, 'commands:\n  check:\n    command: node -e "console.error(1); process.exit(3)"\n    safe: true\n');
  const results = [];
  for (let i = 0; i < 3; i += 1) results.push(await callTool(root, 'nano_run_check', { issue: 'ISSUE-1' }));
  assert.equal(results[0].next[0].tool, 'nano_check');
  assert.ok(results[0].next[0].fix.length >= 1);
  assert.equal(results[2].next[0].tool, null);
  assert.match(results[2].next[0].why, /escalar/);
});
