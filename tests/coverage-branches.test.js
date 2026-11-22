import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { detectProject } from '../src/core/detect.js';
import { commandsTemplate, projectTemplate } from '../src/core/templates.js';
import { numericRule, ruleEnabled, isCodeFile, readQuality } from '../src/core/policy.js';
import { renderCi } from '../src/core/ci.js';
import { createSpec } from '../src/core/specs.js';
import { createMilestone, createBrief, appendDecision } from '../src/core/artifacts.js';
import { scaffoldRepo } from '../src/core/scaffold.js';
import { renderHelp, renderCommandHelp, offeringForCli } from '../src/core/capabilities.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-cov-'));

test('detectProject reconhece linguagens e frameworks por deps', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { next: '14' } }));
  await writeFile(path.join(root, 'tsconfig.json'), '{}');
  await writeFile(path.join(root, 'package-lock.json'), '{}');
  const result = await detectProject(root);
  assert.deepEqual(result.languages, ['javascript', 'typescript']);
  assert.equal(result.framework, 'nextjs');
  assert.equal(result.packageManager, 'npm');
});

test('detectProject cobre outros frameworks e linguagens', async () => {
  for (const [dep, fw] of [['@nestjs/core', 'nestjs'], ['react', 'react'], ['vue', 'vue'], ['express', 'express']]) {
    const root = await dir();
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { [dep]: '1' } }));
    assert.equal((await detectProject(root)).framework, fw);
  }
  const poly = await dir();
  await writeFile(path.join(poly, 'go.mod'), 'module x\n');
  await writeFile(path.join(poly, 'Cargo.toml'), '[package]\n');
  const result = await detectProject(poly);
  assert.ok(result.languages.includes('go'));
  assert.ok(result.languages.includes('rust'));
  assert.equal(result.framework, null);
});

test('commandsTemplate varia por package manager', () => {
  assert.match(commandsTemplate('npm'), /npm run lint/);
  assert.match(commandsTemplate('yarn'), /yarn lint/);
  assert.match(commandsTemplate('bun'), /bun run lint/);
  assert.match(commandsTemplate('pnpm'), /pnpm lint/);
  assert.match(commandsTemplate(null), /configure install/);
});

test('projectTemplate injeta os campos do input', () => {
  const yml = projectTemplate({ name: 'x', type: 'saas', profile: 'strict', language: 'go', framework: 'gin', packageManager: 'gomod', scm: 'github', ci: 'github-actions' });
  assert.match(yml, /name: x/);
  assert.match(yml, /provider: github/);
});

test('numericRule e ruleEnabled cobrem fallback e minimum', () => {
  assert.equal(numericRule({ rules: { a: { enabled: true, value: 5 } } }, 'a', 1), 5);
  assert.equal(numericRule({ rules: { b: { enabled: true, minimum: 7 } } }, 'b', 1), 7);
  assert.equal(numericRule({ rules: { c: { enabled: false } } }, 'c', 9), 9);
  assert.equal(numericRule({}, 'x', 3), 3);
  assert.equal(ruleEnabled({ rules: { d: { enabled: true } } }, 'd'), true);
  assert.equal(ruleEnabled({ rules: {} }, 'z', true), true);
  assert.equal(ruleEnabled({ rules: { e: false } }, 'e', true), false);
});

test('isCodeFile distingue código de texto', () => {
  assert.equal(isCodeFile('a.ts'), true);
  assert.equal(isCodeFile('a.py'), true);
  assert.equal(isCodeFile('a.md'), false);
});

test('readQuality retorna rules vazio sem arquivo', async () => {
  const root = await dir();
  assert.deepEqual(await readQuality(root), { rules: {} });
});

test('renderCi cai no local por padrão', () => {
  assert.match(renderCi('desconhecido').path, /local-check/);
});

test('governança direto no core: spec, milestone, brief, decisão e scaffold', async () => {
  const root = await dir();
  assert.match((await createSpec(root, 'auth')).id, /^001-auth$/);
  assert.match((await createMilestone(root, 'M inicial')).file, /M\d+-m-inicial\.md$/i);
  assert.equal((await createBrief(root, 'proj')).created, true);
  assert.match((await appendDecision(root, 'usar node test')).entry, /usar node test/);
  await scaffoldRepo(root);
  await assert.rejects(() => createSpec(root, ''), /nome/);
});

test('comando desconhecido cai no help global e na oferta aberta', () => {
  assert.equal(renderCommandHelp('inexistente'), renderHelp());
  assert.equal(offeringForCli('inexistente'), 'COMMUNITY');
});
