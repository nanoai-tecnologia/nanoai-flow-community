import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { treeState, parseStatus } from '../src/core/tree-state.js';
import { verificationProof } from '../src/core/verification.js';
import { runGates } from '../src/core/gates.js';
import { checkFlow, acceptFlow, receiptFlow } from '../src/core/flow.js';
import { lastCheck } from '../src/core/flow-state.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// Spec 007, A4: the verification proof is bound to the working tree (HEAD +
// local changes), not only to the commit (CA-13..CA-15).

const ISSUE = 'ISSUE-1';
const stateId = async (root) => (await treeState(root)).stateId;
const edit = (root) => put(root, 'src/app.js', 'export const answer = 43;\n');

test('CA-13: check completo verde e edição de 1 arquivo sem commit: verificationProof recusa com o motivo do RF-A4-2', async () => {
  const root = await flowProject({ requireProof: true });
  const receipt = await receiptFlow(root, { issue: ISSUE });
  assert.equal(receipt.summary.status, 'passed');
  assert.equal(receipt.summary.projectCommandsRun, true);
  assert.equal(receipt.summary.stateId, await stateId(root));
  assert.equal((await verificationProof(root)).proven, true);
  await edit(root);
  const proof = await verificationProof(root);
  assert.equal(proof.proven, false);
  assert.match(proof.reason, /a árvore mudou depois do último check completo/);
  const fast = (await runGates(root, { skipProjectCommands: true })).checks.find((check) => check.name === 'verification:proof');
  assert.equal(fast.status, 'failed', 'o check rápido do Stop hook também recusa');
  assert.match(fast.message, /a árvore mudou depois do último check completo/);
});

test('CA-13: receipt sem stateId (anterior à 1.2) não prova o estado atual', async () => {
  const root = await flowProject({ requireProof: true });
  const receipt = await receiptFlow(root, { issue: ISSUE });
  const { appendReceiptLine } = await import('../src/core/receipt-store.js');
  await appendReceiptLine(root, JSON.stringify({ ...receipt.summary, receiptId: `${receipt.summary.receiptId}-z`, schemaVersion: '1.1', stateId: undefined }));
  const proof = await verificationProof(root);
  assert.equal(proof.proven, false);
  assert.match(proof.reason, /sem stateId/);
});

test('CA-14: mesmo cenário: accept reprova com verification:state e o fix aponta o check', async () => {
  const root = await flowProject();
  assert.equal((await checkFlow(root, { issue: ISSUE })).status, 'passed');
  const clean = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(clean.gaps.some((gap) => gap.kind === 'verification:state'), false);
  await edit(root);
  const stale = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(stale.status, 'failed');
  const gap = stale.gaps.find((item) => item.kind === 'verification:state');
  assert.equal(gap.severity, 'blocker');
  assert.match(gap.message, /a árvore mudou depois do último check/);
  assert.match(gap.fix[0], /nanoctl check --issue ISSUE-1/);
  assert.equal(stale.next[0].tool, 'nano_run_check');
  assert.equal(stale.next[0].cli, 'nanoctl check --issue ISSUE-1');
  await checkFlow(root, { issue: ISSUE });
  const again = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(again.gaps.some((item) => item.kind === 'verification:state'), false, 'check depois da edição libera o aceite');
});

test('CA-14: o check que o receipt roda também conta como último check', async () => {
  const root = await flowProject();
  await checkFlow(root, { issue: ISSUE, skipProjectCommands: true });
  await edit(root);
  await receiptFlow(root, { issue: ISSUE });
  assert.equal((await lastCheck(root)).stateId, await stateId(root));
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(report.gaps.some((item) => item.kind === 'verification:state'), false);
});

test('CA-14: sem check registrado o accept não inventa o gap', async () => {
  const root = await flowProject();
  const report = await acceptFlow(root, { issue: ISSUE, write: false });
  assert.equal(report.gaps.some((item) => item.kind === 'verification:state'), false);
});

test('CA-15: arquivo novo não rastreado muda o stateId; arquivo ignorado não muda', async () => {
  const root = await flowProject();
  await put(root, '.gitignore', '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\ntmp/\n');
  commitAll(root, 'ignora tmp');
  const base = await stateId(root);
  assert.match(base, /^sha256:[0-9a-f]{64}$/);
  assert.equal(await stateId(root), base, 'mesma árvore, mesmo stateId');
  await put(root, 'tmp/saida.log', 'ignorado\n');
  assert.equal(await stateId(root), base, 'arquivo ignorado não conta');
  await put(root, '.nano/history.jsonl', '{"type":"override"}\n');
  assert.equal(await stateId(root), base, 'contabilidade do engine não conta');
  await put(root, 'src/novo.js', 'export const novo = 1;\n');
  const untracked = await stateId(root);
  assert.notEqual(untracked, base, 'arquivo não rastreado conta');
  await put(root, 'src/novo.js', 'export const novo = 2;\n');
  assert.notEqual(await stateId(root), untracked, 'o conteúdo do não rastreado conta');
  await rm(path.join(root, 'src/novo.js'));
  assert.equal(await stateId(root), base, 'voltar ao conteúdo volta ao mesmo stateId');
});

test('stateId: commit muda o estado; git add sem mudar conteúdo não muda', async () => {
  const root = await flowProject();
  await edit(root);
  const edited = await stateId(root);
  execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'ignore' });
  assert.equal(await stateId(root), edited, 'staging não muda a árvore de trabalho');
  commitAll(root, 'edita');
  assert.notEqual(await stateId(root), edited, 'HEAD novo é outro estado');
});

test('stateId: arquivo apagado conta e fora do git é nulo', async () => {
  const root = await flowProject();
  const base = await stateId(root);
  await rm(path.join(root, 'src/app.js'));
  assert.notEqual(await stateId(root), base);
  const loose = await mkdtemp(path.join(tmpdir(), 'nano-state-'));
  assert.deepEqual(await treeState(loose), { head: null, stateId: null, changed: 0 });
});

test('parseStatus lê os registros porcelain v2 (alterado, renomeado, conflito, não rastreado)', () => {
  const head = 'a'.repeat(40);
  const records = [
    `# branch.oid ${head}`, '# branch.head main',
    `1 .M N... 100644 100644 100755 ${head} ${head} src/a b.js`,
    `2 R. N... 100644 100644 100644 ${head} ${head} R100 novo.js`, 'velho.js',
    `u UU N... 100644 100644 100644 100644 ${head} ${head} ${head} conflito.js`,
    '? solto.txt', ''
  ];
  const parsed = parseStatus(records.join('\0'));
  assert.equal(parsed.head, head);
  assert.deepEqual(parsed.entries, [
    { path: 'src/a b.js', mode: '100755' }, { path: 'novo.js', mode: '100644' }, { path: 'velho.js', mode: '000000' },
    { path: 'conflito.js', mode: '100644' }, { path: 'solto.txt', mode: '?' }
  ]);
  assert.equal(parseStatus('# branch.oid (initial)\0').head, null);
});
