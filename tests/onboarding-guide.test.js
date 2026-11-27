import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onboardingGuide } from '../src/core/onboarding-guide.js';
import { onboardingScore } from '../src/core/onboarding.js';
import { initProject } from '../src/core/init.js';
import { installHooks } from '../src/core/hooks.js';
import { scaffoldRepo } from '../src/core/scaffold.js';
import { overview } from '../src/core/overview.js';
import { generateReceipt } from '../src/core/receipt.js';

// The score only needs a receipt on disk; generateReceipt records the check it
// is handed, so a synthetic green one keeps this test off the check machinery.
const GREEN = { status: 'passed', projectCommandsRun: false, capabilities: {}, checks: [] };
import { gitRun } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-ob-'));

test('onboarding em projeto completo: setup, comandos reais, CODEOWNERS e checklist', async () => {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await writeFile(path.join(root, 'requirements.txt'), 'flask\n');
  await initProject(root, {});
  await installHooks(root);
  await scaffoldRepo(root);
  const report = await onboardingGuide(root);
  assert.ok(report.stacks.includes('python'));
  const md = await readFile(path.join(root, 'ONBOARDING.md'), 'utf8');
  assert.match(md, /## 1\. O projeto em um minuto/);
  assert.match(md, /Stacks: \*\*python\*\*/);
  assert.match(md, /pytest/);
  assert.match(md, /@tech-lead/);
  assert.match(md, /Checklist do primeiro dia/);
});

test('onboarding: primeira task vem do gap mais crítico do MIGRATION com fix', async () => {
  const root = await dir();
  const report = await onboardingGuide(root);
  assert.ok(report.gaps >= 1);
  const md = await readFile(path.join(root, 'ONBOARDING.md'), 'utf8');
  assert.match(md, /Sua primeira task/);
  assert.match(md, /BLOCKER/);
  assert.match(md, /nanoctl init --yes/);
});

test('onboarding: projeto sem gaps sugere próxima feature via spec', async () => {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await initProject(root, {});
  await installHooks(root);
  await scaffoldRepo(root);
  const md = (await onboardingGuide(root), await readFile(path.join(root, 'ONBOARDING.md'), 'utf8'));
  assert.match(md, /Nenhum gap pendente/);
  assert.match(md, /nanoctl spec create/);
});

test('onboarding-score: contexto conta ONBOARDING.md — projeto full chega a 100', async () => {
  const root = await dir();
  await gitRun(root, ['init', '-b', 'main']);
  await initProject(root, {});
  await installHooks(root);
  await scaffoldRepo(root);
  await overview(root, { write: true });
  await onboardingGuide(root);
  await generateReceipt(root, { check: GREEN });
  const result = await onboardingScore(root);
  assert.equal(result.score, 100, JSON.stringify(result.dimensions));
});
