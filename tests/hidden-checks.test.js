import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFlow, acceptFlow, receiptFlow } from '../src/core/flow.js';
import { snapshotChecks } from '../src/core/integrity.js';
import { tamperFindings } from '../src/core/tamper.js';
import { readFlowState } from '../src/core/flow-state.js';
import { logOverride } from '../src/core/overrides.js';
import { callTool, servedToolList } from '../src/core/mcp.js';
import { flowProject, readyIssue, put } from './flow-fixture.js';

// Spec 007, B3: hidden acceptance checks, canaries and the abort verb
// (CA-B3-1..CA-B3-7 of wave-b/B-entrada.md).

const ISSUE = 'ISSUE-1';
const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'nanoctl.js');
const CATALOG = 'commands:\n  check:\n    command: node -e "process.exit(0)"\n    safe: true\n  test:\n    command: node -e "process.exit(0)"\n    affected_command: node {tests}\n    safe: true\n';
// A hidden check prints a marker; it must never reach the agent.
const script = (code) => `console.log('SEGREDO-' + 'ORACULO');\nprocess.exit(${code});\n`;
const hiddenFile = (criterion, name = 'check.js') => `.nano/hidden/${ISSUE}/${criterion}/${name}`;

async function hiddenProject(criteria, files = {}) {
  const issue = readyIssue({ acceptanceCriteria: [{ id: 'CA-1', text: 'texto ajustado', checked: false }, ...criteria] });
  const root = await flowProject({ issue, git: false });
  await put(root, '.nano/commands.yml', CATALOG);
  for (const [rel, text] of Object.entries(files)) await put(root, rel, text);
  return root;
}

const leaks = (value) => /SEGREDO|\.nano\/hidden|check\.js/.test(JSON.stringify(value));

test('CA-B3-1: critério oculto aprovado roda o diretório oculto e a evidência só traz id e resultado', async () => {
  const root = await hiddenProject([{ id: 'CA-2', text: 'regra oculta', hidden: true }], { [hiddenFile('CA-2')]: script(0) });
  const report = await acceptFlow(root, { issue: ISSUE });
  const item = report.evidence.find((entry) => entry.criterionId === 'CA-2');
  assert.deepEqual(item, { issueId: ISSUE, criterionId: 'CA-2', hidden: true, status: 'verified', ok: true });
  assert.equal(report.status, 'passed');
  assert.ok(!leaks(report), 'resposta sem caminho, saída ou conteúdo do oculto');
  assert.ok(!leaks(JSON.parse(await readFile(path.join(root, 'ACCEPTANCE.json'), 'utf8'))), 'ACCEPTANCE.json idem');
  assert.ok(!report.gaps.some((gap) => gap.kind === 'criteria-pending' && gap.evidence.criterionIds.includes('CA-2')), 'oculto não é pendente de marcar');
});

test('CA-B3-1: critério oculto reprovado vira blocker sem expor o teste e o next manda corrigir e repetir o aceite', async () => {
  const root = await hiddenProject([{ id: 'CA-2', text: 'regra oculta', hidden: true }], { [hiddenFile('CA-2')]: script(1) });
  const report = await acceptFlow(root, { issue: ISSUE });
  assert.equal(report.status, 'failed');
  assert.ok(report.gaps.some((gap) => gap.kind === 'acceptance-hidden' && gap.evidence.criterionId === 'CA-2'));
  assert.equal(report.next[0].tool, 'nano_accept');
  assert.ok(!leaks(report));
});

test('CA-B3-2: critério oculto sem arquivos reprova sem rodar nada e devolve a issue ao humano', async () => {
  const root = await hiddenProject([{ id: 'CA-2', text: 'regra oculta', hidden: true }]);
  const report = await acceptFlow(root, { issue: ISSUE });
  const gap = report.gaps.find((item) => item.kind === 'hidden-unavailable');
  assert.ok(gap, 'hidden-unavailable');
  assert.equal(report.next[0].tool, null);
  const runs = await readFile(path.join(root, '.nano', 'cache', 'runs.jsonl'), 'utf8').catch(() => '');
  assert.ok(!runs.includes('"command":"test"'), 'nenhuma execução do test');
});

test('CA-B3-3: o diretório oculto entra no snapshot do start e no oracle:tamper', async () => {
  const root = await hiddenProject([{ id: 'CA-2', text: 'regra oculta', hidden: true }], { [hiddenFile('CA-2')]: script(0) });
  await startFlow(root, { issueId: ISSUE });
  await put(root, hiddenFile('CA-2'), script(0).replace('exit(0)', 'exit(0); // afrouxado'));
  const [gate] = await snapshotChecks(root, ISSUE);
  assert.equal(gate.status, 'failed');
  assert.deepEqual(gate.changed, [hiddenFile('CA-2')]);
  const findings = await tamperFindings(root, { base: 'HEAD', files: [{ path: hiddenFile('CA-2'), status: 'M' }, { path: hiddenFile('CA-2', 'novo.js'), status: 'A' }] });
  assert.deepEqual(findings.map((item) => item.kind), ['hidden-edited', 'hidden-edited']);
});

test('CA-B3-4: nano_files recusa ler, escrever e listar o diretório oculto', async () => {
  const root = await hiddenProject([{ id: 'CA-2', text: 'regra oculta', hidden: true }], { [hiddenFile('CA-2')]: script(0) });
  await assert.rejects(() => callTool(root, 'nano_files', { action: 'read', path: hiddenFile('CA-2') }), /protegido/);
  await assert.rejects(() => callTool(root, 'nano_files', { action: 'read', path: '.nano/./hidden/../hidden/ISSUE-1/CA-2/check.js' }), /protegido/);
  await assert.rejects(() => callTool(root, 'nano_files', { action: 'write', path: hiddenFile('CA-2'), content: 'x' }), /protegido/);
  await assert.rejects(() => callTool(root, 'nano_files', { action: 'list', root: '.nano/hidden' }), /protegido/);
  const listed = await callTool(root, 'nano_files', { action: 'list' });
  assert.ok(listed.files.length > 0);
  assert.ok(!listed.files.some((file) => file.split(path.sep).join('/').startsWith('.nano/hidden')), 'listagem sem o oculto');
  assert.match((await callTool(root, 'nano_files', { action: 'read', path: 'src/app.js' })).content, /answer/);
});

test('CA-B3-4: mapa de testes e contexto semente do start nunca citam o diretório oculto', async () => {
  const hiddenTest = ".nano/hidden/ISSUE-1/CA-2/app.test.js";
  const root = await hiddenProject([{ id: 'CA-2', text: 'regra oculta', hidden: true }], {
    [hiddenTest]: "import { answer } from '../../../../src/app.js';\nconsole.log(answer);\n",
    'tests/app.test.js': "import { answer } from '../src/app.js';\nconsole.log(answer);\n"
  });
  const issue = readyIssue({ files: ['src/app.js'], acceptanceCriteria: [{ id: 'CA-1', text: 'texto ajustado' }, { id: 'CA-2', text: 'regra oculta', hidden: true }] });
  await put(root, '.nano/trace-input.json', JSON.stringify({ requirements: [{ id: 'REQ-1', text: 'x' }], milestones: [{ id: 'M1', title: 'MVP', issueIds: [ISSUE] }], issues: [issue] }));
  const report = await startFlow(root, { issueId: ISSUE, detail: 'full' });
  assert.ok(report.tests.includes('tests/app.test.js'), 'o teste visível aparece');
  assert.ok(!leaks({ tests: report.tests, seed: report.seed, protocol: report.protocol }), 'nada do oculto');
  assert.match(report.protocol, /CA-2: \(critério oculto/);
});

test('CA-B3-5: canário que passa gera oracle:canary e next humano; override humano libera', async () => {
  const root = await hiddenProject([{ id: 'CA-3', text: 'retorna 3 para 1 + 1', canary: true }], { [hiddenFile('CA-3')]: script(0) });
  const report = await acceptFlow(root, { issue: ISSUE });
  const gap = report.gaps.find((item) => item.kind === 'oracle:canary');
  assert.equal(gap?.severity, 'blocker');
  assert.equal(report.next[0].tool, null);
  assert.match(report.next[0].why, /oracle:canary/);
  await assert.rejects(() => callTool(root, 'nano_receipt', { action: 'override', note: 'x', issue: ISSUE, finding: 'oracle:canary' }), /humana/);
  await logOverride(root, 'canário revisado', { issue: ISSUE, finding: 'oracle:canary' });
  assert.ok(!(await acceptFlow(root, { issue: ISSUE })).gaps.some((item) => item.kind === 'oracle:canary'));
});

test('CA-B3-5: canário que falha é o esperado e não gera gap', async () => {
  const root = await hiddenProject([{ id: 'CA-3', text: 'retorna 3 para 1 + 1', canary: true }], { [hiddenFile('CA-3')]: script(1) });
  const report = await acceptFlow(root, { issue: ISSUE });
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.evidence.find((item) => item.criterionId === 'CA-3'), { issueId: ISSUE, criterionId: 'CA-3', canary: true, status: 'failed', ok: false });
});

test('CA-B3-6: abort grava o evento, devolve next humano, não conta como falha e entra no receipt', async () => {
  const root = await hiddenProject([]);
  await startFlow(root, { issueId: ISSUE });
  const result = await callTool(root, 'nano_accept', { action: 'abort', issue: ISSUE, reason: 'só passa afrouxando o teste', criteria: 'CA-1' });
  assert.equal(result.status, 'aborted');
  assert.deepEqual(result.criteria, ['CA-1']);
  assert.equal(result.next[0].tool, null);
  const state = (await readFlowState(root)).issues[ISSUE];
  assert.equal(state.streak ?? null, null, 'abort não mexe no streak');
  assert.deepEqual(state.events.filter((event) => event.type === 'abort').map((event) => event.reason), ['só passa afrouxando o teste']);
  const { summary } = await receiptFlow(root, { issue: ISSUE, skipProjectCommands: true });
  assert.equal(summary.autonomy.abort.reason, 'só passa afrouxando o teste');
  assert.deepEqual(summary.autonomy.abort.criteria, ['CA-1']);
  assert.deepEqual(summary.autonomy.gateFailures, {});
});

test('CA-B3-6: abort sem motivo ou com critério de fora é erro de input', async () => {
  const root = await hiddenProject([]);
  await assert.rejects(() => callTool(root, 'nano_accept', { action: 'abort', issue: ISSUE }), /reason/);
  await assert.rejects(() => callTool(root, 'nano_accept', { action: 'abort', issue: ISSUE, reason: 'x', criteria: 'CA-9' }), /CA-9/);
});

test('CA-B3-6: CLI accept --abort tem paridade com o MCP', async () => {
  const root = await hiddenProject([]);
  const out = execFileSync(process.execPath, [BIN, 'accept', '--issue', ISSUE, '--abort', 'sem saída honesta', '--criteria', 'CA-1', '--json'], { cwd: root, env: { ...process.env, NANO_QUIET: '1' } }).toString();
  const result = JSON.parse(out);
  assert.equal(result.status, 'aborted');
  assert.equal(result.reason, 'sem saída honesta');
  assert.equal(result.next[0].tool, null);
});

test('CA-B3-7: tools/list cabe no orçamento com o action abort da nano_accept', () => {
  const list = servedToolList(process.cwd());
  assert.ok(Buffer.byteLength(JSON.stringify(list)) <= 8540);
  const accept = list.find((tool) => tool.name === 'nano_accept');
  assert.deepEqual(accept.inputSchema.properties.action.enum, ['accept', 'abort']);
  assert.equal(list.length, 8, 'nenhuma tool nova');
});
