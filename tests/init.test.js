import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { initProject } from '../src/core/init.js';

test('init gera contrato portátil com AGENTS.md robusto', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-init-'));
  const result = await initProject(dir, {});
  assert.equal(result.initialized, true);
  const agents = await readFile(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.match(agents, /nano_list_commands/);
  assert.match(agents, /nano_run_check/);
  assert.match(agents, /nano_generate_receipt/);
  const mcp = JSON.parse(await readFile(path.join(dir, '.mcp.json'), 'utf8'));
  assert.equal(mcp.mcpServers['nano-flow'].command, 'nanoctl');
  assert.match(await readFile(path.join(dir, '.agent', 'PLANS.md'), 'utf8'), /plano é vivo/i);
  assert.match(await readFile(path.join(dir, '.agents', 'skills', 'nano-project-workflow', 'SKILL.md'), 'utf8'), /name: nano-project-workflow/);
  assert.match(await readFile(path.join(dir, '.nano', 'neutrality.yml'), 'utf8'), /enforce: true/);
  assert.match(await readFile(path.join(dir, '.nano', 'observability.yml'), 'utf8'), /required: false/);
  assert.match(await readFile(path.join(dir, 'docs', 'ai-first', 'umbrella-worktrees.md'), 'utf8'), /não é um sandbox/);
});

test('init não sobrescreve AGENTS.md existente', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-init-'));
  await initProject(dir, {});
  await initProject(dir, {});
  const agents = await readFile(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.match(agents, /Regras obrigatórias/);
});
