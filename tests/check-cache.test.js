import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCheck, receiptCheck } from '../src/core/checks.js';
import { generateReceipt } from '../src/core/receipt.js';
import { appendReceiptLine } from '../src/core/receipt-store.js';
import { verificationProof, CACHED_MISMATCH } from '../src/core/verification.js';
import { readRuns } from '../src/core/runs.js';
import { treeState } from '../src/core/tree-state.js';
import { affectedPlan } from '../src/core/affected.js';
import { graphContent } from '../src/core/affected-run.js';
import { conciseCheck } from '../src/core/concise.js';
import {
  withResultCache, cacheable, cacheSettings, shouldVerify, toolchainId, cacheKey, primeCacheMemo, flushResultCache, CACHE_DIR, VERIFY_RATE_DEFAULT
} from '../src/core/check-cache.js';
import { git, CATALOG, project, commandOutput } from './affected-fixture.js';

// Spec 007, B1: check results cached by content (CA-B1-1..CA-B1-8).

delete process.env.NANO_SLOT_HELD;

const runsOf = async (dir, name = 'test') => (await readRuns(dir)).filter((run) => run.command === name).length;
const entries = async (dir) => (await readdir(path.join(dir, CACHE_DIR)).catch(() => [])).filter((name) => name.endsWith('.json'));
const green = () => ({ ok: true, code: 0, stdout: 'verde', stderr: '' });
const SAFE = { command: 'node -v', safe: true };

function counter(results = [green()]) {
  const calls = { count: 0 };
  calls.execute = async () => results[Math.min(calls.count++, results.length - 1)];
  return calls;
}

async function withProjectYml(dir, extra) {
  await writeFile(path.join(dir, '.nano/project.yml'), `project:\n  name: afetados\nresources:\n  slots_dir: ${path.join(dir, '.slots').replace(/\\/g, '/')}\n${extra}`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'project');
}

// Sampling off: a hit asserted here must not be one of the re-verified 10%.
async function cachedProject() {
  const dir = await project(CATALOG, { green: true });
  await withProjectYml(dir, '  cache_verify_rate: 0\n');
  return dir;
}

test('CA-B1-1: segundo check sem mudança reaproveita o verde do cache, sem executar, e o receipt grava cached', async () => {
  const dir = await cachedProject();
  const first = await runCheck(dir, {});
  assert.equal(first.status, 'passed');
  assert.equal(first.cached, undefined);
  assert.equal(await runsOf(dir), 1);
  const second = await runCheck(dir, {});
  assert.equal(second.status, 'passed');
  assert.equal(await runsOf(dir), 1, 'o comando não rodou de novo');
  assert.equal(second.cached.length, 1);
  assert.equal(second.cached[0].command, 'test');
  assert.equal(second.cached[0].scope, 'tree');
  assert.match(second.cached[0].key, /^sha256:[0-9a-f]{64}$/);
  assert.ok(second.cached[0].at);
  const child = second.checks.find((item) => item.name === 'commands:check').result.results[0];
  // Spec 007 C3 (RF-C3-8): the hit also carries the content seal the receipt pins.
  assert.match(second.cached[0].digest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(child.cached, { key: second.cached[0].key, scope: 'tree', at: second.cached[0].at, digest: second.cached[0].digest });
  assert.match(commandOutput(second), /ran:all/, 'a saída gravada volta junto');
  assert.deepEqual(conciseCheck(second).cached, [{ command: 'test', at: second.cached[0].at }]);
  const receipt = await generateReceipt(dir, { check: await receiptCheck(dir, {}) });
  assert.equal(receipt.summary.cached[0].key, second.cached[0].key);
});

test('CA-B1-2: resultado vermelho nunca é gravado; o check seguinte executa de novo', async () => {
  const dir = await project(CATALOG.replace('command: node run-tests.mjs\n', 'command: node -e "process.exit(3)"\n'));
  assert.equal((await runCheck(dir, {})).status, 'failed');
  assert.equal((await runCheck(dir, {})).status, 'failed');
  assert.equal(await runsOf(dir), 2);
  assert.deepEqual(await entries(dir), []);
});

test('CA-B1-3: arquivo rastreado ou linha de comando mudam a chave; voltar ao conteúdo volta a acertar', async () => {
  const dir = await cachedProject();
  await runCheck(dir, {});
  await writeFile(path.join(dir, 'src/c.js'), 'export const c = () => 30;\n');
  assert.equal((await runCheck(dir, {})).cached, undefined, 'conteúdo novo, chave nova');
  await writeFile(path.join(dir, 'src/c.js'), 'export const c = () => 3;\n');
  assert.equal((await runCheck(dir, {})).cached?.length, 1, 'conteúdo de volta, mesma chave');
  assert.equal(await runsOf(dir), 2);
  const key = (line) => cacheKey({ name: 'test', commandLine: line, scope: 'tree', content: 'sha256:x', toolchain: 't' });
  assert.notEqual(key('node run-tests.mjs'), key('node run-tests.mjs --bail'));
});

test('CA-B1-3: toolchain (Node, lockfile, NODE_ENV) entra na chave', async () => {
  const dir = await project(CATALOG, { green: true });
  const base = await toolchainId(dir);
  assert.equal(await toolchainId(dir), base, 'determinística');
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'cache-test';
  try { assert.notEqual(await toolchainId(dir), base); } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
  await writeFile(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3}\n');
  assert.notEqual(await toolchainId(dir), base, 'lockfile muda a toolchain');
});

test('CA-B1-4: no modo afetado, arquivo do grafo fora do fecho mantém a chave; arquivo do fecho e documento mudam', async () => {
  const dir = await cachedProject();
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  const content = async () => graphContent(dir, await affectedPlan(dir));
  const first = await content();
  await writeFile(path.join(dir, 'src/solta.js'), 'export const solta = 1;\n');
  assert.equal(await content(), first, 'arquivo que nenhum teste selecionado alcança não entra');
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 5;\n');
  const closure = await content();
  assert.notEqual(closure, first, 'arquivo do fecho entra');
  await writeFile(path.join(dir, 'NOTAS.md'), '# notas\n');
  assert.notEqual(await content(), closure, 'arquivo fora do grafo entra');
  const once = await runCheck(dir, { affected: true });
  const twice = await runCheck(dir, { affected: true });
  assert.equal(once.cached, undefined);
  assert.equal(twice.cached[0].scope, 'graph');
  assert.match(commandOutput(twice), /ran:tests\/a\.test\.js/);
});

test('CA-B1-5: sem safe, cache: false, audit, fora do git e check_cache: false nunca gravam', async () => {
  assert.equal(cacheable('test', { command: 'x' }), false);
  assert.equal(cacheable('test', { command: 'x', safe: true, cache: false }), false);
  assert.equal(cacheable('test', { command: 'x', safe: true, destructive: true }), false);
  assert.equal(cacheable('audit', { command: 'npm audit', safe: true }), false);
  assert.equal(cacheable('audit', { command: 'npm audit', safe: true, cache: true }), true);
  assert.deepEqual(cacheSettings(null), { enabled: true, verifyRate: VERIFY_RATE_DEFAULT });
  assert.deepEqual(cacheSettings({ resources: { check_cache: false, cache_verify_rate: 2 } }), { enabled: false, verifyRate: VERIFY_RATE_DEFAULT });
  const loose = await mkdtemp(path.join(tmpdir(), 'nano-cache-'));
  const outside = counter();
  for (let i = 0; i < 2; i += 1) await withResultCache(loose, 'x', SAFE, {}, outside.execute);
  assert.equal(outside.count, 2, 'fora do git não há chave');
  const dir = await project(CATALOG, { green: true });
  await withProjectYml(dir, '  check_cache: false\n');
  const off = counter();
  for (let i = 0; i < 2; i += 1) await withResultCache(dir, 'x', SAFE, {}, off.execute);
  assert.equal(off.count, 2);
  assert.deepEqual(await entries(dir), []);
});

test('CA-B1-6: amostragem determinística; reverificação divergente marca cache:stale e apaga a entrada', async () => {
  assert.equal(shouldVerify('sha256:a', 3, 0.5), shouldVerify('sha256:a', 3, 0.5));
  assert.equal(shouldVerify('sha256:a', 0, 0), false);
  assert.equal(shouldVerify('sha256:a', 0, 1), true);
  const sampled = Array.from({ length: 1000 }, (_, index) => shouldVerify(`sha256:${index}`, 0, 0.1)).filter(Boolean).length;
  assert.ok(sampled > 50 && sampled < 150, `~10% amostrado (${sampled})`);
  const dir = await project(CATALOG, { green: true });
  await withProjectYml(dir, '  cache_verify_rate: 1\n');
  const calls = counter([green(), green(), { ok: false, code: 1, stdout: '', stderr: 'quebrou' }]);
  await withResultCache(dir, 'x', SAFE, {}, calls.execute);
  assert.equal((await withResultCache(dir, 'x', SAFE, {}, calls.execute)).cached, undefined, 'taxa 1: o acerto roda de novo');
  const stale = await withResultCache(dir, 'x', SAFE, {}, calls.execute);
  assert.equal(calls.count, 3);
  assert.equal(stale.ok, false, 'vale a execução nova');
  assert.equal(stale.cacheStale.command, 'x');
  assert.deepEqual(await entries(dir), [], 'entrada velha apagada');
});

test('CA-B1-6: no check, cache velho vira aviso cache:stale e o check falha com o resultado novo', async () => {
  const flag = 'node -e "process.exit(require(\'fs\').existsSync(\'fail.flag\') ? 1 : 0)"';
  const dir = await project(CATALOG.replace('command: node run-tests.mjs\n', `command: ${flag}\n`), { green: true });
  await writeFile(path.join(dir, '.gitignore'), '.nano/cache/\n.nano/receipts/\n.slots/\nfail.flag\n');
  await withProjectYml(dir, '  cache_verify_rate: 0\n');
  assert.equal((await runCheck(dir, {})).status, 'passed');
  await writeFile(path.join(dir, 'fail.flag'), 'x\n');
  assert.equal((await runCheck(dir, {})).status, 'passed', 'sem amostragem o verde velho seria reaproveitado');
  await withProjectYml(dir, '  cache_verify_rate: 1\n');
  await rm(path.join(dir, 'fail.flag'));
  assert.equal((await runCheck(dir, {})).status, 'passed');
  await writeFile(path.join(dir, 'fail.flag'), 'x\n');
  const stale = await runCheck(dir, {});
  assert.equal(stale.status, 'failed');
  const warning = stale.checks.find((item) => item.name === 'cache:stale');
  assert.equal(warning.status, 'warning');
  assert.equal(warning.command, 'test');
});

test('CA-B1-7: verificationProof aceita cache de chave completa igual e recusa outra toolchain ou escopo graph', async () => {
  const dir = await cachedProject();
  await generateReceipt(dir, { check: await receiptCheck(dir, {}) });
  const reused = await generateReceipt(dir, { check: await receiptCheck(dir, {}) });
  assert.equal(reused.summary.cached[0].scope, 'tree');
  assert.equal((await verificationProof(dir)).proven, true, 'chave completa igual à atual prova');
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'outra-toolchain';
  try {
    const proof = await verificationProof(dir);
    assert.equal(proof.proven, false);
    assert.match(proof.reason, new RegExp(CACHED_MISMATCH));
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previous;
  }
  const graph = { ...reused.summary, receiptId: `${reused.summary.receiptId}-g`, cached: [{ ...reused.summary.cached[0], scope: 'graph' }] };
  await appendReceiptLine(dir, JSON.stringify(graph));
  assert.match((await verificationProof(dir)).reason, /escopo graph/);
});

test('CA-B1-8: comando que escreve na árvore durante a execução não grava resultado', async () => {
  const dir = await project(CATALOG, { green: true });
  const writes = async () => { await writeFile(path.join(dir, 'saida.txt'), `${Math.random()}\n`); return green(); };
  await withResultCache(dir, 'x', SAFE, {}, writes);
  assert.deepEqual(await entries(dir), [], 'sem memo: compara na hora');
  const memo = new Map();
  primeCacheMemo(memo, treeState(dir));
  await withResultCache(dir, 'y', SAFE, { memo }, writes);
  await flushResultCache(dir, memo);
  assert.deepEqual(await entries(dir), [], 'com memo do check: compara no fim');
  const still = new Map();
  primeCacheMemo(still, treeState(dir));
  await withResultCache(dir, 'z', SAFE, { memo: still }, async () => green());
  await flushResultCache(dir, still);
  assert.equal((await entries(dir)).length, 1, 'árvore parada grava');
});
