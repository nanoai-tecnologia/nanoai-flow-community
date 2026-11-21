import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contextCacheGate, contextBudgetGate, contextFreshGate, volatileFindings, citedPaths } from '../src/core/context.js';
import { emit } from '../src/core/emitters.js';
import { listFiles } from '../src/core/fs.js';
import { readQuality } from '../src/core/policy.js';
import { initProject } from '../src/core/init.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function project(rules, skills = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-context-'));
  await mkdir(path.join(dir, '.nano', 'model'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'model', 'rules.md'), rules);
  for (const [name, files] of Object.entries(skills)) {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.join(dir, '.nano', 'model', 'skills', name), { recursive: true });
      await writeFile(path.join(dir, '.nano', 'model', 'skills', name, file), content);
    }
  }
  return dir;
}

const quality = (rules = {}) => ({ rules });
const SKILL = (name) => `---\nname: ${name}\ndescription: Skill de teste\n---\n\n# ${name}\n`;

test('CA-09: context:cache-stable reprova data ISO, UUID e caminho absoluto; passa após remoção', async () => {
  const dir = await project('# Regras\n\nGerado em 2026-11-21T10:00:00Z\nId 123e4567-e89b-12d3-a456-426614174000\nVeja C:\\Users\\dev\\repo e /home/dev/repo\n');
  const failed = await contextCacheGate(dir, quality());
  assert.equal(failed.status, 'failed');
  const kinds = new Set(failed.findings.map((item) => item.kind));
  for (const kind of ['data/hora ISO', 'UUID', 'caminho absoluto']) assert.ok(kinds.has(kind), `faltou ${kind}`);
  await writeFile(path.join(dir, '.nano', 'model', 'rules.md'), '# Regras\n\nUse `.nano/` e `~/.nano/slots`.\n');
  assert.equal((await contextCacheGate(dir, quality())).status, 'passed');
});

test('CA-09: allowlist do quality.yml libera a linha; regra desligada passa', async () => {
  const dir = await project('# Regras\n\nProtocolo MCP 2025-06-18 suportado.\n');
  assert.equal((await contextCacheGate(dir, quality())).status, 'failed');
  assert.equal((await contextCacheGate(dir, quality({ context_cache_stable: { enabled: true, allowlist: ['Protocolo MCP 2025-06-18'] } }))).status, 'passed');
  assert.equal((await contextCacheGate(dir, quality({ context_cache_stable: { enabled: false } }))).status, 'passed');
});

test('volatileFindings acha hash, timestamp e contador; ignora versão e número curto', () => {
  const findings = volatileFindings('x.md', 'commit 3bf4349ab12cd\nepoch 1763712000000\nexecução #42\nversão 1.5.0, ADR 0008, issue #12');
  assert.deepEqual(findings.map((item) => item.kind), ['hash', 'timestamp', 'contador']);
});

test('CA-10: duas execuções de emit sem mudança de fonte geram bytes idênticos', async () => {
  const dir = await project('# Regras\n\nTexto estável.\n', { demo: { 'SKILL.md': SKILL('demo') } });
  const snapshot = async () => {
    const files = (await listFiles(dir)).filter((file) => !file.includes(`${path.sep}.nano${path.sep}`)).sort();
    return Promise.all(files.map(async (file) => [path.relative(dir, file), (await readFile(file)).toString('base64')]));
  };
  await emit(dir, { ide: 'all' });
  const first = await snapshot();
  const second = await emit(dir, { ide: 'all' });
  assert.ok(second.changes.every((change) => change.action === 'unchanged'), JSON.stringify(second.changes));
  assert.deepEqual(await snapshot(), first);
  assert.ok(first.length > 5);
});

test('CA-34: context:budget reprova AGENTS.md acima de 100 linhas e skill com 4 módulos', async () => {
  const long = `# Regras\n${Array.from({ length: 105 }, (_, index) => `- item ${index}`).join('\n')}\n`;
  const four = { 'SKILL.md': SKILL('grande'), 'a.md': 'a', 'b.md': 'b', 'c.md': 'c' };
  const dir = await project(long, { grande: four, pequena: { 'SKILL.md': SKILL('pequena'), 'ref.md': 'r' } });
  const gate = await contextBudgetGate(dir, quality());
  assert.equal(gate.status, 'failed');
  assert.ok(gate.findings.some((item) => item.file === 'AGENTS.md' && item.kind === 'linhas' && item.value === 106));
  const skills = gate.findings.filter((item) => item.kind === 'módulos de skill');
  assert.deepEqual(skills.map((item) => [item.file, item.value]), [['.nano/model/skills/grande', 4]]);
  const relaxed = quality({ context_budget: { enabled: true, max_lines: 200, allowlist: ['grande'] } });
  assert.equal((await contextBudgetGate(dir, relaxed)).status, 'passed');
});

test('CA-34: context:budget mede bytes também', async () => {
  const dir = await project(`# Regras\n\n${'x'.repeat(13000)}\n`);
  const gate = await contextBudgetGate(dir, quality());
  assert.ok(gate.findings.some((item) => item.kind === 'bytes'));
});

test('context:fresh reprova link e arquivo citado que não existem; ignora placeholder e URL', async () => {
  const dir = await project('# Regras\n\nVeja [guia](docs/guia.md), `src/sumiu.js`, `specs/NNN-slug/`, `<id>/x`, [site](https://exemplo.dev) e `.nano/model/rules.md`.\n');
  const gate = await contextFreshGate(dir, quality());
  assert.equal(gate.status, 'failed');
  assert.deepEqual([...new Set(gate.findings.map((item) => item.cited))].sort(), ['docs/guia.md', 'src/sumiu.js']);
  await mkdir(path.join(dir, 'docs'), { recursive: true });
  await writeFile(path.join(dir, 'docs', 'guia.md'), '# guia');
  const allow = quality({ context_fresh: { enabled: true, allowlist: ['src/sumiu.js'] } });
  assert.equal((await contextFreshGate(dir, allow)).status, 'passed');
});

test('citedPaths só pega caminhos relativos com barra', () => {
  assert.deepEqual(citedPaths('`nano_run_check` `a/b.js` [x](../c.md) `/abs/path` `http://x/y` `~/.nano/slots`'), ['../c.md', 'a/b.js']);
});

test('gates de contexto passam no próprio repo do engine', async () => {
  const policy = await readQuality(ROOT);
  for (const gate of [contextCacheGate, contextBudgetGate, contextFreshGate]) {
    const result = await gate(ROOT, policy);
    assert.equal(result.status, 'passed', `${result.name}: ${JSON.stringify(result.findings)}`);
  }
});

test('gates de contexto passam num projeto recém-iniciado', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-context-init-'));
  await initProject(dir, { yes: true });
  const policy = await readQuality(dir);
  for (const gate of [contextCacheGate, contextBudgetGate, contextFreshGate]) {
    const result = await gate(dir, policy);
    assert.equal(result.status, 'passed', `${result.name}: ${JSON.stringify(result.findings)}`);
  }
});

test('context:fresh não reprova citação a caminho que o git ignora (artefato local)', async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = await project('# Regras\n\nPlano vivo em `.agent/PLANS.md` e guia em `docs/sumiu.md`.\n');
  await writeFile(path.join(dir, '.gitignore'), '.agent/\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const gate = await contextFreshGate(dir, quality());
  assert.deepEqual([...new Set(gate.findings.map((item) => item.cited))], ['docs/sumiu.md']);
});
