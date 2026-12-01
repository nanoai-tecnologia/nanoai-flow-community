import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck, receiptCheck } from '../src/core/checks.js';
import { generateReceipt } from '../src/core/receipt.js';

// The receipt records a check it is handed; run it the way the flow does.
const receiptOf = async (dir, options) => generateReceipt(dir, { ...options, check: await receiptCheck(dir, options) });
import { verificationProof } from '../src/core/verification.js';
import { start } from '../src/core/start.js';
import { codeTestMap, graphQuery } from '../src/core/graph-query.js';
import { git, CATALOG, project, commandOutput } from './affected-fixture.js';

delete process.env.NANO_SLOT_HELD;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('CA-15: check --affected roda só os testes alcançados e registra affected no resultado', async () => {
  const dir = await project();
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  const check = await runCheck(dir, { affected: true });
  assert.deepEqual(check.affected, { mode: 'affected', tests: ['tests/a.test.js'], fallbackReason: null });
  assert.match(commandOutput(check), /ran:tests\/a\.test\.js/);
  const full = await runCheck(dir, {});
  assert.equal(full.affected, undefined);
  assert.match(commandOutput(full), /ran:all/);
});

test('CA-16: check --affected com mudança em commands.yml roda a suíte completa com fallbackReason', async () => {
  const dir = await project();
  await writeFile(path.join(dir, '.nano/commands.yml'), `${CATALOG}  extra:\n    command: node -v\n    safe: true\n`);
  const check = await runCheck(dir, { affected: true });
  assert.equal(check.affected.mode, 'full');
  assert.match(check.affected.fallbackReason, /commands\.yml/);
  assert.match(commandOutput(check), /ran:all/);
});

test('check --affected sem affected_command no catálogo cai para a suíte completa', async () => {
  const dir = await project(CATALOG.replace('    affected_command: node run-tests.mjs {tests}\n', ''));
  await writeFile(path.join(dir, 'src/c.js'), 'export const c = () => 4;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'muda c');
  const check = await runCheck(dir, { affected: true, base: 'HEAD~1' });
  assert.equal(check.affected.mode, 'full');
  assert.match(check.affected.fallbackReason, /affected_command/);
});

test('check --affected sem teste alcançado não roda a suíte e diz isso', async () => {
  const dir = await project();
  await writeFile(path.join(dir, 'src/solta.js'), 'export const solta = 1;\n');
  const check = await runCheck(dir, { affected: true });
  assert.deepEqual(check.affected.tests, []);
  assert.match(commandOutput(check), /nenhum teste alcança o diff/);
});

test('CA-17: receipt só com --affected não é prova de verificação; o completo é', async () => {
  const dir = await project(CATALOG, { green: true });
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'muda b');
  const affected = await receiptOf(dir, { affected: true, base: 'HEAD~1' });
  assert.equal(affected.summary.affected.mode, 'affected');
  const refused = await verificationProof(dir);
  assert.equal(refused.proven, false);
  assert.match(refused.reason, /só rodou testes afetados; rode o check completo/);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const full = await receiptOf(dir, {});
  assert.equal(full.summary.affected, undefined);
  assert.equal((await verificationProof(dir)).proven, true);
});

test('CA-17: receipt com affected.mode full (fallback) também é prova', async () => {
  const dir = await project(CATALOG, { green: true });
  await writeFile(path.join(dir, 'package.json'), '{}\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'pkg');
  const receipt = await receiptOf(dir, { affected: true, base: 'HEAD~1' });
  assert.equal(receipt.summary.affected.mode, 'full');
  assert.equal((await verificationProof(dir)).proven, true);
});

test('CA-35: nano_start de issue que toca src/core/runner.js lista tests/runtime.test.js em tests', async () => {
  const input = {
    schemaVersion: '1.0', requirements: [{ id: 'REQ-1', text: 'r' }], milestones: [{ id: 'M1', title: 'm', issueIds: ['ISSUE-1'] }],
    issues: [{ id: 'ISSUE-1', title: 'Ajustar `src/core/runner.js`', state: 'open', column: 'Todo', milestone: 'M1', requirementIds: ['REQ-1'], labels: ['feat'], files: ['src/core/runner.js'], acceptanceCriteria: [{ id: 'AC-1', text: 'ok' }] }]
  };
  const report = await start(ROOT, { issueId: 'ISSUE-1', input, write: false });
  assert.ok(report.tests.includes('tests/runtime.test.js'), JSON.stringify(report.tests));
  assert.ok(report.tests.length <= 20);
  assert.match(report.protocol, /Estes testes cobrem o que você vai mexer/);
});

test('mapa código→teste: arquivos citados no título valem; sem arquivo no grafo vem o motivo', async () => {
  const map = await codeTestMap(ROOT, ['src/core/slots.js']);
  assert.ok(map.tests.includes('tests/slots.test.js'));
  const none = await codeTestMap(ROOT, ['docs/nao-existe.md']);
  assert.equal(none.tests, undefined);
  assert.match(none.testsReason, /nenhum arquivo da issue/);
});

test('grafo (core): deps de src/core/runner.js incluem commands.js (MCP em parity-flow.test.js)', async () => {
  const result = await graphQuery(ROOT, { query: 'deps', target: 'src/core/runner.js' });
  assert.ok(result.graph.files.includes('src/core/commands.js'));
});

test('spec 008: mudança só em .nano/trace-input.json não força a suíte completa (board, não código)', async () => {
  const { affectedPlan } = await import('../src/core/affected.js');
  const dir = await project();
  await writeFile(path.join(dir, '.nano/trace-input.json'), '{"schemaVersion":"1.0","issues":[]}\n');
  const board = await affectedPlan(dir);
  assert.equal(board.mode, 'affected', board.fallbackReason);
  assert.deepEqual(board.tests, [], 'board sozinho não alcança teste de projeto');
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n'); // reaches tests/a.test.js
  const withCode = await affectedPlan(dir);
  assert.deepEqual([withCode.mode, withCode.tests], ['affected', ['tests/a.test.js']], 'o board junto do código não atrapalha a seleção');
  await writeFile(path.join(dir, '.nano/project.yml'), 'project:\n  name: x\nscm:\n  provider: local\n'); // config still forces full
  assert.equal((await affectedPlan(dir)).mode, 'full', 'config em .nano ainda força completo');
});
