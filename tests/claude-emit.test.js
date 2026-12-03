import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { emit, seedModel, emittedTargets } from '../src/core/emitters.js';
import { exists } from '../src/core/fs.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-claude-emit-'));

// Deterministic emission across OSes: a Windows checkout (CRLF) and a Linux one
// (LF) must emit the SAME target set, or the lockfile (spec 008 08-6) generated
// on one OS fails on the other. Before the fix the local scope vanished with
// CRLF because the critical section was matched by a regex anchored on \n.
async function monorepoEol(eol) {
  const root = await dir();
  await seedModel(root);
  await writeFile(path.join(root, 'package.json'), '{"name":"root"}');
  await mkdir(path.join(root, 'api'), { recursive: true });
  await writeFile(path.join(root, 'api', 'requirements.txt'), 'flask\n');
  const rulesFile = path.join(root, '.nano', 'model', 'rules.md');
  await writeFile(rulesFile, (await readFile(rulesFile, 'utf8')).replace(/\r?\n/g, eol));
  return root;
}

async function monorepo() {
  const root = await dir();
  await seedModel(root);
  await writeFile(path.join(root, 'package.json'), '{"name":"root"}');
  await mkdir(path.join(root, 'api'), { recursive: true });
  await writeFile(path.join(root, 'api', 'requirements.txt'), 'flask\n');
  return root;
}

test('emit cria settings Claude e preserva customização existente', async () => {
  const root = await dir();
  await seedModel(root);
  await emit(root, { ide: 'claude' });
  const settingsFile = path.join(root, '.claude', 'settings.json');
  const settings = JSON.parse(await readFile(settingsFile, 'utf8'));
  assert.ok(settings.hooks.Stop);
  assert.ok(settings.hooks.PreToolUse);
  await writeFile(settingsFile, '{"custom":true}');
  await emit(root, { ide: 'claude' });
  assert.equal(await readFile(settingsFile, 'utf8'), '{"custom":true}');
});

test('subdiretório com stack própria recebe contexto Claude local', async () => {
  const root = await monorepo();
  const result = await emit(root, { ide: 'claude' });
  assert.ok(result.changes.some((change) => change.file === 'api/CLAUDE.md'));
  const scope = await readFile(path.join(root, 'api', 'CLAUDE.md'), 'utf8');
  assert.match(scope, /Regras obrigatórias/);
  assert.match(scope, /nano_check/);
  assert.match(scope, /raiz/);
});

test('subdiretório com stack própria recebe AGENTS local sem clobber', async () => {
  const root = await monorepo();
  const result = await emit(root, { ide: 'agents' });
  assert.ok(result.changes.some((change) => change.file === 'api/AGENTS.md'));
  const local = path.join(root, 'api', 'AGENTS.md');
  assert.match(await readFile(local, 'utf8'), /Regras obrigatórias/);
  await writeFile(local, '# Regra local customizada\n');
  await emit(root, { ide: 'codex' });
  assert.equal(await readFile(local, 'utf8'), '# Regra local customizada\n');
});

test('emittedTargets é idêntico com rules.md em CRLF ou LF (determinismo cross-OS)', async () => {
  const targets = async (eol) => (await emittedTargets(await monorepoEol(eol))).map((target) => target.file).sort();
  const crlf = await targets('\r\n');
  assert.deepEqual(crlf, await targets('\n'));
  assert.ok(crlf.includes('api/CLAUDE.md') && crlf.includes('api/AGENTS.md'), 'escopo local deve sair mesmo com CRLF');
});

test('dry-run não grava scope local', async () => {
  const root = await monorepo();
  await emit(root, { ide: 'claude', dryRun: true });
  assert.equal(await exists(path.join(root, 'api', 'CLAUDE.md')), false);
});

test('skill sem frontmatter recebe metadados e skill rica permanece intacta', async () => {
  const root = await dir();
  await seedModel(root);
  const skills = path.join(root, '.nano', 'model', 'skills');
  await mkdir(skills, { recursive: true });
  await writeFile(path.join(skills, 'deploy.md'), '# Rodar deploy seguro\n\nPassos...\n');
  const rich = '---\nname: custom\ndescription: já rico\nallowed-tools: Read\n---\n\ncorpo\n';
  await writeFile(path.join(skills, 'custom.md'), rich);
  await emit(root, { ide: 'claude' });
  const deploy = await readFile(path.join(root, '.claude', 'skills', 'deploy', 'SKILL.md'), 'utf8');
  assert.match(deploy, /name: deploy/);
  assert.match(deploy, /when_to_use: ["']?Rodar deploy seguro["']?/);
  assert.equal(await readFile(path.join(root, '.claude', 'skills', 'custom', 'SKILL.md'), 'utf8'), rich);
});

test('skill estruturada preserva resources e assets em Claude e Agent Skills', async () => {
  const root = await dir();
  await seedModel(root);
  const skill = path.join(root, '.nano', 'model', 'skills', 'release-safe');
  await mkdir(path.join(skill, 'references'), { recursive: true });
  await mkdir(path.join(skill, 'assets'), { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '---\nname: release-safe\ndescription: Valida releases do projeto.\n---\n\nPassos.\n');
  await writeFile(path.join(skill, 'references', 'checklist.md'), '# Checklist\n');
  await writeFile(path.join(skill, 'assets', 'sample.bin'), Buffer.from([0, 255, 7]));
  await emit(root, { ide: 'all' });
  for (const prefix of ['.agents/skills', '.claude/skills']) {
    assert.match(await readFile(path.join(root, prefix, 'release-safe', 'SKILL.md'), 'utf8'), /release-safe/);
    assert.equal(await readFile(path.join(root, prefix, 'release-safe', 'references', 'checklist.md'), 'utf8'), '# Checklist\n');
    assert.deepEqual(await readFile(path.join(root, prefix, 'release-safe', 'assets', 'sample.bin')), Buffer.from([0, 255, 7]));
  }
});

test('skill estruturada com name divergente falha de forma explícita', async () => {
  const root = await dir();
  const skill = path.join(root, '.nano', 'model', 'skills', 'deploy-safe');
  await mkdir(skill, { recursive: true });
  await writeFile(path.join(skill, 'SKILL.md'), '---\nname: outro\ndescription: x\n---\n');
  await assert.rejects(() => emit(root, { ide: 'agents' }), /name deve ser deploy-safe/);
});

test('hooks Codex são create-only e não sobrescrevem configuração do projeto', async () => {
  const root = await dir();
  await seedModel(root);
  await emit(root, { ide: 'codex' });
  const hooks = path.join(root, '.codex', 'hooks.json');
  assert.ok(JSON.parse(await readFile(hooks, 'utf8')).hooks.Stop);
  await writeFile(hooks, '{"custom":true}');
  await emit(root, { ide: 'codex' });
  assert.equal(await readFile(hooks, 'utf8'), '{"custom":true}');
});
