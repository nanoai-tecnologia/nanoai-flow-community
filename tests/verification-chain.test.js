import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, appendFile, readdir, rm, mkdtemp } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateReceipt } from '../src/core/receipt.js';
import { latestReceipt, migrateReceipts } from '../src/core/receipt-store.js';
import { linkHash } from '../src/core/receipt-chain.js';
import { receiptStatement, STATEMENT_TYPE, PREDICATE_TYPE } from '../src/core/receipt-statement.js';
import { verifyReceipts } from '../src/core/receipt-verify.js';
import { verificationProof } from '../src/core/verification.js';
import { treeState } from '../src/core/tree-state.js';
import { withResultCache, treeKey, CACHE_DIR } from '../src/core/check-cache.js';
import { flowProject, put, commitAll } from './flow-fixture.js';

// Spec 007, wave C, C3: verifiable receipts (CA-C3-1..CA-C3-11 of
// wave-c/C3-receipt-intoto.md). CA-C3-11 is the spec 006 CA-22 line-size test
// (receipt-format.test.js), kept green.

const usageInfo = { usage: null, usageReason: 'sem adapter', usageWarnings: [] };
const CHECK_LINE = 'node -e "process.exit(0)"';
const jsonl = (root) => path.join(root, '.nano', 'receipts', 'receipts.jsonl');
const lines = async (root) => (await readFile(jsonl(root), 'utf8')).trim().split('\n');
const git = (root, args) => execFileSync('git', args, { cwd: root }).toString().trim();
const sha = (text) => createHash('sha256').update(text).digest('hex');

async function green(root, extra = {}) {
  const run = { name: 'check', ok: true, results: [{ name: 'test', command: CHECK_LINE, ok: true, code: 0 }] };
  return { status: 'passed', projectCommandsRun: true, capabilities: {}, checks: [{ name: 'commands:check', status: 'passed', result: run }], stateId: (await treeState(root)).stateId, ...extra };
}

const receipt = async (root, extra = {}, options = {}) => generateReceipt(root, { check: await green(root, extra), usageInfo, ...options });

async function editLine(root, index, edit) {
  const all = await lines(root);
  all[index] = edit(all[index]);
  await writeFile(jsonl(root), `${all.join('\n')}\n`);
}

test('CA-C3-1: receipt 1.3 reconstrói o Statement in-toto v1 ligado à tree do git e ao stateId', async () => {
  const root = await flowProject();
  const files = { 'tests/a.test.js': 'abc' };
  await put(root, '.nano/state/integrity.json', JSON.stringify({ issues: { 'I-1': { createdAt: '2026-11-24T00:00:00.000Z', files } } }));
  const { summary } = await receipt(root, {}, { issue: 'I-1' });
  assert.equal(summary.schemaVersion, '1.3');
  const statement = receiptStatement(await latestReceipt(root));
  assert.equal(statement._type, STATEMENT_TYPE);
  assert.equal(statement.predicateType, PREDICATE_TYPE);
  assert.deepEqual(statement.subject[0].digest, { gitTree: git(root, ['rev-parse', 'HEAD^{tree}']), nanoStateId: summary.stateId.slice(7) });
  const { predicate } = statement;
  assert.equal(predicate.stateId, summary.stateId);
  assert.deepEqual(predicate.gates, [{ name: 'commands:check', status: 'passed' }]);
  assert.equal(predicate.commands[0].name, 'test');
  assert.equal(predicate.commands[0].key, await treeKey(root, 'test', CHECK_LINE, summary.stateId), 'hash de comando = chave de conteúdo do B1');
  assert.equal(predicate.oracleSnapshot, `sha256:${sha(JSON.stringify(files))}`);
  assert.equal(predicate.harness.toolsHash, summary.harness.toolsHash);
  assert.equal((await lines(root))[0].includes('"_type"'), false, 'a linha guarda só o que não se reconstrói');
});

test('CA-C3-2: cada linha liga a anterior por sha256 (gênese null) e receipt verify aprova', async () => {
  const root = await flowProject();
  for (let index = 0; index < 3; index += 1) await receipt(root);
  const all = await lines(root);
  assert.equal(JSON.parse(all[0]).prev, null);
  assert.equal(JSON.parse(all[1]).prev, linkHash(all[0]));
  assert.equal(JSON.parse(all[2]).prev, linkHash(all[1]));
  const report = await verifyReceipts(root);
  assert.equal(report.status, 'passed');
  assert.equal(report.chain.jsonl.records, 3);
  assert.equal(report.signatures.configured, false);
  assert.equal((await verificationProof(root)).proven, true);
});

test('CA-C3-3: editar linha do meio quebra o elo seguinte; a prova reprova com o passo humano', async () => {
  const root = await flowProject();
  for (let index = 0; index < 3; index += 1) await receipt(root);
  const second = JSON.parse((await lines(root))[1]).receiptId;
  await editLine(root, 1, (line) => line.replace('"exitCode":0', '"exitCode":1'));
  const report = await verifyReceipts(root);
  assert.equal(report.status, 'failed');
  assert.equal(report.broken.store, 'jsonl');
  assert.equal(report.broken.position, 3);
  assert.notEqual(report.broken.receiptId, second);
  const proof = await verificationProof(root);
  assert.equal(proof.proven, false);
  assert.match(proof.reason, /cadeia de receipts quebrada em receipts\.jsonl, registro 3/);
  assert.match(proof.reason, /Passo humano: inspecione com `nanoctl receipt verify`/);
});

test('CA-C3-3: trocar o último receipt de vermelho para verde é pego pelo topo gravado pelo engine', async () => {
  const root = await flowProject();
  await receipt(root);
  await receipt(root, { status: 'failed' });
  await editLine(root, 1, (line) => line.replace('"status":"failed","exitCode":1', '"status":"passed","exitCode":0'));
  assert.equal((await latestReceipt(root)).status, 'passed', 'o leitor vê a linha adulterada');
  const proof = await verificationProof(root);
  assert.equal(proof.proven, false);
  assert.match(proof.reason, /último registro difere do que o engine gravou/);
});

test('CA-C3-4: linha verde forjada sem cadeia no fim é recusada; remover linha do meio quebra a cadeia', async () => {
  const root = await flowProject();
  await receipt(root);
  await receipt(root, { status: 'failed' });
  const forged = { ...JSON.parse((await lines(root))[0]), receiptId: '9999-forjado', status: 'passed' };
  delete forged.prev;
  await appendFile(jsonl(root), `${JSON.stringify(forged)}\n`);
  assert.match((await verificationProof(root)).reason, /receipt sem cadeia de hash/);
  const other = await flowProject();
  for (let index = 0; index < 3; index += 1) await receipt(other);
  const all = await lines(other);
  await writeFile(jsonl(other), `${[all[0], all[2]].join('\n')}\n`);
  const report = await verifyReceipts(other);
  assert.equal(report.broken.position, 2);
  assert.match(report.broken.reason, /prev não confere/);
});

test('CA-C3-5: layout dir encadeia summary.json e acusa pasta editada', async () => {
  const root = await flowProject();
  await put(root, '.nano/project.yml', 'name: x\nreceipts:\n  layout: dir\n');
  commitAll(root, 'layout dir');
  const first = await receipt(root);
  const second = await receipt(root);
  assert.equal(first.summary.prev, null);
  const firstText = await readFile(path.join(first.dir, 'summary.json'), 'utf8');
  assert.equal(second.summary.prev, linkHash(firstText));
  assert.equal((await verifyReceipts(root)).status, 'passed');
  assert.equal((await verificationProof(root)).proven, true);
  await writeFile(path.join(first.dir, 'summary.json'), firstText.replace('"exitCode": 0', '"exitCode": 1'));
  const report = await verifyReceipts(root);
  assert.deepEqual([report.broken.store, report.broken.position], ['dir', 2]);
});

test('CA-C3-8: linhas 1.2 sem cadeia ganham chainStart na próxima escrita, sem reescrever o histórico', async () => {
  const root = await flowProject();
  const legacy = [{ schemaVersion: '1.2', receiptId: '2026-01-01T00-00-00-000Z', status: 'passed' }, { schemaVersion: '1.2', receiptId: '2026-01-02T00-00-00-000Z', status: 'failed' }].map((item) => JSON.stringify(item));
  await put(root, '.nano/receipts/receipts.jsonl', `${legacy.join('\n')}\n`);
  await receipt(root);
  const all = await lines(root);
  assert.deepEqual(all.slice(0, 2), legacy, 'linhas legadas intactas');
  const chained = JSON.parse(all[2]);
  assert.equal(chained.prev, linkHash(legacy[1]));
  assert.deepEqual(chained.chainStart, { lines: 2, digest: linkHash(legacy.map((line) => `${line}\n`).join('')) });
  const report = await verifyReceipts(root);
  assert.equal(report.status, 'passed');
  assert.equal(report.chain.jsonl.legacy, 2);
});

test('CA-C3-8: receipt migrate ancora um arquivo só legado; editar linha legada depois quebra a cadeia', async () => {
  const root = await flowProject();
  const legacy = ['01', '02'].map((day) => `${JSON.stringify({ schemaVersion: '1.2', receiptId: `2026-01-${day}T00-00-00-000Z`, status: 'passed', projectCommandsRun: true })}\n`).join('');
  await put(root, '.nano/receipts/receipts.jsonl', legacy);
  const migrated = await migrateReceipts(root);
  assert.equal(migrated.migrated, 0);
  assert.equal(migrated.chainStart.lines, 2);
  const all = await lines(root);
  assert.equal(`${all[0]}\n${all[1]}\n`, legacy, 'nenhuma linha legada reescrita');
  assert.equal(JSON.parse(all[2]).receiptId, undefined, 'marcador não é receipt');
  assert.equal((await migrateReceipts(root)).chainStart, undefined, 'idempotente');
  assert.equal((await verifyReceipts(root)).status, 'passed');
  assert.equal((await verificationProof(root)).reason, 'receipt sem cadeia de hash (anterior ao receipt 1.3); rode o check completo e gere um receipt novo');
  await editLine(root, 0, (line) => line.replace('passed', 'failed'));
  assert.match((await verifyReceipts(root)).broken.reason, /chainStart não confere/);
});

test('CA-C3-9: entrada de cache adulterada é ignorada; receipt cuja entrada sumiu não prova', async () => {
  const root = await flowProject();
  const command = { command: CHECK_LINE, safe: true };
  const ok = { command: CHECK_LINE, code: 0, ok: true, stdout: 'ok', stderr: '' };
  let runs = 0;
  const execute = async () => { runs += 1; return ok; };
  await withResultCache(root, 'check', command, {}, execute);
  const [name] = await readdir(path.join(root, CACHE_DIR));
  const file = path.join(root, CACHE_DIR, name);
  const entry = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify({ ...entry, result: { ...entry.result, stdout: 'forjado' } }));
  await withResultCache(root, 'check', command, {}, execute);
  assert.equal(runs, 2, 'selo não confere: executa de novo');
  const stored = JSON.parse(await readFile(file, 'utf8'));
  const cached = [{ command: 'check', commandLine: CHECK_LINE, key: stored.key, scope: 'tree', at: stored.at, digest: stored.digest }];
  await receipt(root, { cached });
  assert.equal((await verificationProof(root)).proven, true);
  await rm(file);
  assert.match((await verificationProof(root)).reason, /entrada de cache em que o receipt se apoiou mudou ou sumiu/);
});

test('CA-C3-10: nano_receipt action verify responde pelo MCP dentro do orçamento de tools/list', async () => {
  const { callTool, servedToolList } = await import('../src/core/mcp.js');
  const { MCP_BYTES } = await import('../src/core/context.js');
  const root = await flowProject();
  await receipt(root);
  const report = await callTool(root, 'nano_receipt', { action: 'verify' });
  assert.equal(report.status, 'passed');
  assert.equal(report.latest.statement._type, STATEMENT_TYPE);
  const tools = servedToolList(root);
  assert.ok(tools.find((tool) => tool.name === 'nano_receipt').inputSchema.properties.action.enum.includes('verify'));
  assert.ok(Buffer.byteLength(JSON.stringify(tools)) <= MCP_BYTES);
});

test('CA-C3-3: nanoctl receipt verify sai com 1 e aponta o elo quebrado', async () => {
  const root = await flowProject();
  await receipt(root);
  await receipt(root);
  await editLine(root, 0, (line) => line.replace('"exitCode":0', '"exitCode":1'));
  const cli = path.resolve('bin', 'nanoctl.js');
  const run = spawnSync(process.execPath, [cli, 'receipt', 'verify', '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).broken.position, 2);
  const human = spawnSync(process.execPath, [cli, 'receipt', 'verify'], { cwd: root, encoding: 'utf8' });
  assert.match(human.stdout, /receipt verify: failed — elo quebrado: jsonl, registro 2/);
});

// --- signature (RF-C3-4, RF-C3-6): throwaway keys in temp dirs only ---

const KEYGEN = spawnSync('ssh-keygen', ['-?'], { encoding: 'utf8' });
const NO_KEYGEN = KEYGEN.error ? `ssh-keygen indisponível (${KEYGEN.error.code}); assinatura não testada nesta máquina` : false;

async function throwawayKey(label) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-c3-key-'));
  const key = path.join(dir, 'id_ed25519');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', label, '-f', key]);
  return { key, signer: `${label} namespaces="nano-receipt" ${(await readFile(`${key}.pub`, 'utf8')).trim()}\n` };
}

async function signedProject(signer, extra = '') {
  const root = await flowProject();
  await put(root, '.nano/project.yml', `name: x\nreceipt:\n  sign: ssh\n  key: '${signer.key.split(path.sep).join('/')}'\n${extra}`);
  await put(root, '.nano/policies/allowed_signers', signer.signer);
  commitAll(root, 'assinatura');
  return root;
}

test('CA-C3-6: receipt assinado com ssh-keygen: assinatura destacada, sem material de chave, verificada pelos signatários', { skip: NO_KEYGEN }, async () => {
  const alice = await throwawayKey('alice');
  const root = await signedProject(alice);
  const result = await receipt(root);
  assert.equal(result.signature.status, 'signed', result.signature.reason);
  const sig = await readFile(path.join(root, '.nano', 'receipts', 'sig', `${result.summary.receiptId}.sig`), 'utf8');
  assert.match(sig, /BEGIN SSH SIGNATURE/);
  const line = (await lines(root))[0];
  assert.equal(line.includes(alice.signer.split(' ')[3]), false, 'chave pública fora da linha');
  assert.equal(/PRIVATE|BEGIN SSH/.test(line), false, 'nada de chave na linha');
  const report = await verifyReceipts(root);
  assert.deepEqual([report.status, report.signatures.valid, report.signatures.invalid], ['passed', 1, []]);
  const mallory = await throwawayKey('mallory');
  await put(root, '.nano/policies/allowed_signers', mallory.signer);
  const foreign = await verifyReceipts(root);
  assert.equal(foreign.status, 'failed');
  assert.match(foreign.signatures.invalid[0].reason, /não confere/);
});

test('CA-C3-6: assinatura de outro conteúdo não vale para o receipt', { skip: NO_KEYGEN }, async () => {
  const alice = await throwawayKey('alice');
  const root = await signedProject(alice);
  const first = await receipt(root);
  const second = await receipt(root);
  const sigDir = path.join(root, '.nano', 'receipts', 'sig');
  await writeFile(path.join(sigDir, `${second.summary.receiptId}.sig`), await readFile(path.join(sigDir, `${first.summary.receiptId}.sig`)));
  const report = await verifyReceipts(root);
  assert.deepEqual(report.signatures.invalid.map((item) => item.receiptId), [second.summary.receiptId]);
});

test('CA-C3-7: require_signature exige assinatura válida e recusa resultado em cache', { skip: NO_KEYGEN }, async () => {
  const unsigned = await flowProject({ requireProof: true });
  await put(unsigned, '.nano/project.yml', 'name: x\nreceipt:\n  require_signature: true\n');
  commitAll(unsigned, 'estrito');
  await receipt(unsigned);
  assert.match((await verificationProof(unsigned)).reason, /require_signature: assinatura do último receipt inválida \(sem assinatura\)/);
  const alice = await throwawayKey('alice');
  const root = await signedProject(alice, '  require_signature: true\n');
  await receipt(root);
  assert.equal((await verificationProof(root)).proven, true);
  await receipt(root, { cached: [{ command: 'test', key: `sha256:${'0'.repeat(64)}`, scope: 'tree', at: 'x' }] });
  assert.match((await verificationProof(root)).reason, /resultado em cache não prova/);
});

test('CA-C3-7: no modo estrito o check do receipt roda sem cache (rule de quality.yml)', async () => {
  const { checkFlow, receiptFlow } = await import('../src/core/flow.js');
  const root = await flowProject();
  await put(root, '.nano/policies/quality.yml', 'schema_version: 1.0\nrules:\n  require_verification_proof:\n    enabled: true\n    require_signature: true\n');
  commitAll(root, 'estrito pela policy');
  await checkFlow(root, {});
  const strict = await receiptFlow(root, {});
  assert.equal(strict.summary.cached, undefined, 'nenhum resultado reaproveitado do cache');
});
