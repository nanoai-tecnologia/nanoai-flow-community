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
const loaded = async () => ({ othersHeavy: 1, freeAtStartMb: 8000, freeMb: 8000, reserveMb: 2048 });
const idle = async () => ({ freeAtStartMb: 8000, freeMb: 8000, reserveMb: 2048, othersHeavy: 0 });

test('stretchPolicy usa 3× por padrão e aceita desligar com 1', () => {
  assert.deepEqual(stretchPolicy(), { stretchMax: 3 });
  assert.deepEqual(stretchPolicy({ timeout_stretch_max: 1 }), { stretchMax: 1 });
  assert.deepEqual(stretchPolicy({ timeout_stretch_max: 0.5 }), { stretchMax: 1 });
});

test('loadReasons só conta carga de fora: pesados de outras sessões e memória curta desde o início', () => {
  assert.deepEqual(loadReasons({}), []);
  assert.deepEqual(loadReasons({ freeAtStartMb: 6000, freeMb: 6000, reserveMb: 2048, othersHeavy: 0 }), []);
  assert.deepEqual(loadReasons({ busyPct: 100, freeAtStartMb: 6000, freeMb: 6000, reserveMb: 2048, othersHeavy: 0 }), [], 'CPU não é sinal');
  assert.deepEqual(loadReasons({ freeAtStartMb: 6000, freeMb: 1500, reserveMb: 3072, othersHeavy: 0 }), [], 'memória que o próprio comando consumiu não conta');
  const reasons = loadReasons({ freeAtStartMb: 1800, freeMb: 1700, reserveMb: 3072, othersHeavy: 2 });
  assert.equal(reasons.length, 2);
  assert.match(reasons[0], /2 comando/);
  assert.match(reasons[1], /1700 MB < reserva 3072 MB desde o início/);
});

test('planDeadline estende em janelas de 25% só com carga e para no teto', () => {
  const plan = planDeadline(600, { stretchMax: 3 });
  assert.equal(plan.firstMs, 600000);
  assert.equal(plan.maxMs, 1800000);
  assert.equal(plan.extend(600000, []), 0, 'sem carga: vence no prazo base');
  assert.equal(plan.extend(600000, ['1 comando(s) pesado(s) de outras sessões']), 150000);
  assert.equal(plan.extend(1750000, ['1 comando(s) pesado(s) de outras sessões']), 50000, 'a última janela só vai até o teto');
  assert.equal(plan.extend(1800000, ['1 comando(s) pesado(s) de outras sessões']), 0, 'no teto, vence mesmo com carga');
  assert.deepEqual(plan.extensions.map((item) => item.extraS), [150, 50]);
});

test('loadAwareDeadline com stretch 1 não consulta a máquina', async () => {
  let probed = false;
  const deadline = loadAwareDeadline(10, { timeout_stretch_max: 1 }, async () => { probed = true; return { othersHeavy: 1 }; });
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
  assert.ok(sample.freeAtStartMb > 0);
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

test('comando que satura a CPU sozinho não estica: vence no prazo base', async () => {
  // A lone machine as the probe sees it with the command spinning: CPU at 100%,
  // no other session's heavy command, memory above the reserve.
  const alone = async () => ({ busyPct: 100, freeAtStartMb: 8000, freeMb: 7900, reserveMb: 2048, othersHeavy: 0 });
  const spin = `${node} -e "const end = Date.now() + 20000; while (Date.now() < end) {}"`;
  const startedAt = Date.now();
  const result = await runShell(spin, process.cwd(), loadAwareDeadline(1, {}, alone));
  assert.equal(result.timedOut, true);
  assert.equal(result.timeoutExtensions, undefined);
  assert.ok(Date.now() - startedAt < 15000, `voltou em ${Date.now() - startedAt} ms`);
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
