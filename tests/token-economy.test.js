import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startFlow, checkFlow } from '../src/core/flow.js';
import { callTool } from '../src/core/mcp.js';
import { flowProject, put, initGit, readyIssue, traceInput } from './flow-fixture.js';

// Spec 007, token economy (k=5 eval of 1.9.3): turns the engine itself caused.
// Each turn re-reads the whole context, so a call saved is cache read saved.

process.env.NANO_INTEGRITY_DIR ??= await mkdtemp(path.join(tmpdir(), 'nano-mirror-'));

test('start sem trace-input devolve o arquivo a escrever, não um erro seco', async () => {
  const root = await flowProject();
  await rm(path.join(root, '.nano', 'trace-input.json'));
  await assert.rejects(() => startFlow(root, { issueId: 'EVAL-1' }), (error) => {
    assert.match(error.message, /EVAL-1: sem \.nano[\\/]trace-input\.json/);
    const template = JSON.parse(error.message.split('Template: ')[1]);
    assert.equal(template.issues[0].id, 'EVAL-1');
    assert.equal(template.issues[0].column, 'Ready');
    assert.ok(template.issues[0].acceptanceCriteria.length, 'o DoR exige critério');
    return true;
  });
});

test('start de issue fora do trace-input devolve a entrada a acrescentar', async () => {
  const root = await flowProject();
  await assert.rejects(() => startFlow(root, { issueId: 'EVAL-2' }), /EVAL-2: a issue não está .*Template: \{"id":"EVAL-2"/);
});

test('check verde já diz o que marcar no quadro: o primeiro accept passa limpo', async () => {
  const root = await flowProject({ git: false, issue: readyIssue({ assignees: [] }) });
  initGit(root);
  await startFlow(root, { issueId: 'ISSUE-1' });
  const result = await checkFlow(root, { issue: 'ISSUE-1', skipProjectCommands: true });
  const accept = result.next.find((step) => step.tool === 'nano_accept');
  assert.ok(accept, 'o próximo passo é o accept');
  assert.match(accept.why, /atualize o quadro/);
  assert.ok(accept.fix.some((line) => /Critérios ainda não marcados: CA-1/.test(line)));
});

test('nano_receipt pelo MCP devolve o essencial; detail full devolve tudo', async () => {
  const root = await flowProject({ git: false, issue: readyIssue({ assignees: ['agent'], column: 'Doing' }) });
  await put(root, '.nano/trace-input.json', JSON.stringify(traceInput(readyIssue({ assignees: ['agent'], column: 'Doing' }))));
  initGit(root);
  const concise = await callTool(root, 'nano_receipt', { issue: 'ISSUE-1', skipProjectCommands: true });
  assert.ok(concise.summary.receiptId);
  assert.equal(concise.summary.harness, undefined);
  assert.equal(concise.summary.cached, undefined);
  assert.ok(JSON.stringify(concise).length < 1500, `${JSON.stringify(concise).length} bytes`);
  const full = await callTool(root, 'nano_receipt', { issue: 'ISSUE-1', skipProjectCommands: true, detail: 'full' });
  assert.ok(full.summary.harness, 'full mantém o manifesto do harness');
});
