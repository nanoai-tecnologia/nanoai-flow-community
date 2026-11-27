import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startFlow, checkFlow } from '../src/core/flow.js';
import { start } from '../src/core/start.js';
import { callTool } from '../src/core/mcp.js';
import { issueTemplate } from '../src/core/start-bootstrap.js';
import { flowProject, put, initGit, readyIssue, traceInput } from './flow-fixture.js';

// Spec 007, token economy (k=5 eval of 1.9.3): turns the engine itself caused.
// Each turn re-reads the whole context, so a call saved is cache read saved.

process.env.NANO_INTEGRITY_DIR ??= await mkdtemp(path.join(tmpdir(), 'nano-mirror-'));

test('start sem trace-input devolve o arquivo a escrever, não um erro seco', async () => {
  const root = await flowProject();
  await rm(path.join(root, '.nano', 'trace-input.json'));
  await assert.rejects(() => startFlow(root, { issueId: 'EVAL-1' }), (error) => {
    assert.match(error.message, /EVAL-1: sem \.nano\/trace-input\.json/);
    const template = JSON.parse(error.message.split('Template: ')[1]);
    assert.equal(template.issues[0].id, 'EVAL-1');
    assert.equal(template.issues[0].column, 'Ready');
    return true;
  });
});

test('o erro cita o arquivo que o start procurou (inputPath)', async () => {
  const root = await flowProject();
  await assert.rejects(() => start(root, { issueId: 'EVAL-1', inputPath: 'boards/x.json', write: false }), /sem boards\/x\.json/);
});

test('issue fora do trace-input: lista as que existem, sem template', async () => {
  const root = await flowProject();
  await assert.rejects(() => startFlow(root, { issueId: 'EVAL-2' }), (error) => {
    assert.match(error.message, /EVAL-2: a issue não está em .*Issues no arquivo: ISSUE-1\./);
    assert.equal(error.message.includes('Template:'), false);
    return true;
  });
});

test('start sem id nem trace-input segue erro operacional', async () => {
  const root = await flowProject();
  await rm(path.join(root, '.nano', 'trace-input.json'));
  await assert.rejects(() => start(root, { write: false }), /\(vazio\)/);
});

test('template sem preencher não passa no DoR; o agente preenche e repete', async () => {
  const root = await flowProject();
  await writeFile(path.join(root, '.nano', 'trace-input.json'), JSON.stringify(traceInput(issueTemplate('EVAL-3'))));
  const report = await startFlow(root, { issueId: 'EVAL-3' });
  assert.equal(report.ready, false);
  const gap = report.gaps.find((item) => item.kind === 'placeholder');
  assert.match(gap.message, /por preencher: title, labels, files, CA-1\.text, CA-1\.testCommandRef\./);
  assert.equal(report.next[0].tool, 'nano_start', 'o próprio agente deixou os placeholders');
});

test('issue sem critério segue pedindo humano: o critério é o oráculo do projeto', async () => {
  const root = await flowProject({ issue: readyIssue({ acceptanceCriteria: [] }) });
  const report = await startFlow(root, { issueId: 'ISSUE-1' });
  assert.equal(report.next[0].tool, null);
});

test('start pronto traz a orientação de código enxuto uma vez', async () => {
  const root = await flowProject();
  const report = await startFlow(root, { issueId: 'ISSUE-1' });
  assert.ok(report.next.some((step) => (step.fix ?? []).some((line) => /código enxuto/.test(line))));
});

test('check verde já diz o que marcar no quadro: o primeiro accept passa limpo', async () => {
  const root = await flowProject({ git: false, issue: readyIssue({ assignees: [] }) });
  initGit(root);
  await startFlow(root, { issueId: 'ISSUE-1' });
  const result = await checkFlow(root, { issue: 'ISSUE-1', skipProjectCommands: true });
  const accept = result.next.find((step) => step.tool === 'nano_accept');
  assert.match(accept.why, /atualize o quadro/);
  assert.ok(accept.fix.some((line) => /Critérios ainda não marcados: CA-1/.test(line)));
});

test('nano_receipt devolve o essencial; detail full e o alias antigo devolvem tudo', async () => {
  const issue = readyIssue({ assignees: ['agent'], column: 'Doing' });
  const root = await flowProject({ git: false, issue });
  await put(root, '.nano/trace-input.json', JSON.stringify(traceInput(issue)));
  initGit(root);
  const concise = await callTool(root, 'nano_receipt', { issue: 'ISSUE-1', skipProjectCommands: true });
  assert.ok(concise.summary.receiptId);
  assert.equal(concise.summary.schemaVersion, '1.3');
  assert.equal(concise.summary.harness, undefined);
  assert.ok(JSON.stringify(concise).length < 1500, `${JSON.stringify(concise).length} bytes`);
  const full = await callTool(root, 'nano_receipt', { issue: 'ISSUE-1', skipProjectCommands: true, detail: 'full' });
  assert.ok(full.summary.harness);
  const legacy = await callTool(root, 'nano_generate_receipt', { issue: 'ISSUE-1', skipProjectCommands: true });
  assert.ok(legacy.summary.harness, 'o alias antigo segue com o receipt completo');
});
