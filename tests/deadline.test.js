import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { stretchPolicy, loadReasons, planDeadline, loadAwareDeadline, machineProbe } from '../src/core/deadline.js';
import { runShell, descendantsOf } from '../src/core/shell.js';

const node = JSON.stringify(process.execPath);
const sleeper = (ms) => `${node} -e "setTimeout(() => {}, ${ms})"`;
const loaded = async () => ({ busyPct: 100 });
const idle = async () => ({ busyPct: 10, freeMb: 8000, reserveMb: 2048, othersHeavy: 0 });

test('stretchPolicy usa 3× e 85% por padrão e aceita desligar com 1', () => {
  assert.deepEqual(stretchPolicy(), { stretchMax: 3, busyPct: 85 });
  assert.deepEqual(stretchPolicy({ timeout_stretch_max: 1, timeout_busy_pct: 70 }), { stretchMax: 1, busyPct: 70 });
  assert.deepEqual(stretchPolicy({ timeout_stretch_max: 0.5, timeout_busy_pct: 'x' }), { stretchMax: 1, busyPct: 85 });
});

test('loadReasons aponta CPU, memória abaixo da reserva e pesados de outras sessões', () => {
  const policy = stretchPolicy();
  assert.deepEqual(loadReasons({ busyPct: 40, freeMb: 6000, reserveMb: 2048, othersHeavy: 0 }, policy), []);
  assert.deepEqual(loadReasons({}, policy), []);
  const reasons = loadReasons({ busyPct: 97, freeMb: 1700, reserveMb: 3072, othersHeavy: 2 }, policy);
  assert.equal(reasons.length, 3);
  assert.match(reasons[0], /CPU 97%/);
  assert.match(reasons[1], /1700 MB < reserva 3072 MB/);
  assert.match(reasons[2], /2 comando/);
});

test('planDeadline estende em janelas de 25% só com carga e para no teto', () => {
  const plan = planDeadline(600, { stretchMax: 3 });
  assert.equal(plan.firstMs, 600000);
  assert.equal(plan.maxMs, 1800000);
  assert.equal(plan.extend(600000, []), 0, 'sem carga: vence no prazo base');
  assert.equal(plan.extend(600000, ['CPU 97%']), 150000);
  assert.equal(plan.extend(1750000, ['CPU 97%']), 50000, 'a última janela só vai até o teto');
  assert.equal(plan.extend(1800000, ['CPU 97%']), 0, 'no teto, vence mesmo com carga');
  assert.deepEqual(plan.extensions.map((item) => item.extraS), [150, 50]);
});

test('loadAwareDeadline com stretch 1 não consulta a máquina', async () => {
  let probed = false;
  const deadline = loadAwareDeadline(10, { timeout_stretch_max: 1 }, async () => { probed = true; return { busyPct: 100 }; });
  assert.equal(await deadline.next(10000), 0);
  assert.equal(probed, false);
});

test('loadAwareDeadline trata falha da sonda como máquina sem carga', async () => {
  const deadline = loadAwareDeadline(10, {}, async () => { throw new Error('sem leitura'); });
  assert.equal(await deadline.next(10000), 0);
});

test('machineProbe mede a máquina e não conta a própria vaga como de outra sessão', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-deadline-slots-'));
  const slot = (id) => JSON.stringify({ id, pid: process.pid, host: os.hostname(), command: 'coverage', project: 'p', weight: 1, since: Date.now(), expiresAt: Date.now() + 60000 });
  await writeFile(path.join(dir, 'proprio.slot'), slot('proprio'));
  await writeFile(path.join(dir, 'outro.slot'), slot('outro'));
  const probe = machineProbe({ slots_dir: dir }, ['proprio']);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const sample = await probe();
  assert.ok(sample.busyPct === null || (sample.busyPct >= 0 && sample.busyPct <= 100));
  assert.ok(sample.freeMb > 0);
  assert.ok(sample.reserveMb >= 2048);
  assert.equal(sample.othersHeavy, 1);
  assert.equal((await machineProbe({ slots_dir: dir }, ['proprio', 'outro'])()).othersHeavy, 0);
});

test('máquina carregada estende o prazo e o comando lento termina verde', async () => {
  const deadline = loadAwareDeadline(1, { timeout_stretch_max: 8 }, loaded);
  const result = await runShell(sleeper(2000), process.cwd(), deadline);
  assert.equal(result.ok, true);
  assert.equal(result.timedOut, false);
  assert.ok(result.timeoutExtensions >= 1);
});

test('máquina ociosa mantém o prazo base: comando travado vence no timeout', async () => {
  const startedAt = Date.now();
  const result = await runShell(sleeper(30000), process.cwd(), loadAwareDeadline(1, {}, idle));
  assert.equal(result.timedOut, true);
  assert.equal(result.ok, false);
  assert.equal(result.timeoutExtensions, undefined);
  assert.ok(Date.now() - startedAt < 20000);
});

test('timeout derruba a árvore: neto segurando o stdout não segura a chamada', async () => {
  const script = "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' }); setTimeout(() => {}, 60000)";
  const startedAt = Date.now();
  const result = await runShell(`${node} -e "${script}"`, process.cwd(), loadAwareDeadline(1, {}, idle));
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - startedAt < 30000, `voltou em ${Date.now() - startedAt} ms`);
});

test('descendantsOf acha netos na listagem do ps', () => {
  const listing = ' 10 1\n 11 10\n 12 11\n 13 1\nlixo\n 14 12\n';
  assert.deepEqual(descendantsOf(10, listing), [11, 12, 14]);
  assert.deepEqual(descendantsOf(99, listing), []);
});
