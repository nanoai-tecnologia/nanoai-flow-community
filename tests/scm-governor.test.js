import test from 'node:test';
import assert from 'node:assert/strict';
import { governorRegistry } from '../src/core/scm-governor.js';

// Umbrella ADR 0013 (consume side): the per-host governor — token-bucket rate
// budget, concurrency semaphore and circuit breaker — with an injected clock.

const ok = async () => ({ status: 200 });
const failed = (response) => response.status >= 500;

test('token-bucket: gasta a capacidade na hora e espera o refill além dela', async () => {
  const clock = { t: 0 };
  const slept = [];
  const reg = governorRegistry({ now: () => clock.t, sleep: async (ms) => { slept.push(ms); clock.t += ms; }, capacity: 2, refillPerSec: 1, maxConcurrent: 10 });
  await reg.run('h', ok);
  await reg.run('h', ok);
  assert.deepEqual(slept, [], 'os dois primeiros passam sem esperar');
  await reg.run('h', ok);
  assert.deepEqual(slept, [1000], 'o terceiro espera um token (1/s)');
});

test('semáforo: nunca mais que maxConcurrent em voo no mesmo host', async () => {
  const reg = governorRegistry({ capacity: 1000, refillPerSec: 1000, maxConcurrent: 1 });
  let active = 0;
  let peak = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const body = (wait) => async () => { active += 1; peak = Math.max(peak, active); if (wait) await held; active -= 1; return { status: 200 }; };
  const first = reg.run('h', body(true));
  const second = reg.run('h', body(false));
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  assert.equal(peak, 1, 'o segundo fica na fila enquanto o primeiro segura o slot');
  release();
  await Promise.all([first, second]);
  assert.equal(peak, 1);
});

test('disjuntor: abre após N falhas, recusa rápido e half-open fecha no sucesso', async () => {
  const clock = { t: 0 };
  const reg = governorRegistry({ now: () => clock.t, sleep: async () => {}, capacity: 1000, refillPerSec: 1000, maxConcurrent: 10, failureThreshold: 2, cooldownMs: 1000 });
  const down = async () => ({ status: 503 });
  await reg.run('h', down, failed);
  assert.equal(reg.state('h'), 'closed', 'uma falha não abre');
  await reg.run('h', down, failed);
  assert.equal(reg.state('h'), 'open', 'duas falhas consecutivas abrem');
  let probed = false;
  await assert.rejects(() => reg.run('h', async () => { probed = true; return { status: 200 }; }, failed), (error) => error.code === 'CIRCUIT_OPEN');
  assert.equal(probed, false, 'aberto recusa antes de bater no provedor');
  clock.t += 1001;
  await reg.run('h', ok, failed);
  assert.equal(reg.state('h'), 'closed', 'a prova em half-open fecha o disjuntor');
});

test('disjuntor half-open: sob concorrência só uma sonda chega ao provedor', async () => {
  const clock = { t: 0 };
  const reg = governorRegistry({ now: () => clock.t, sleep: async () => {}, capacity: 1000, refillPerSec: 1000, maxConcurrent: 6, failureThreshold: 1, cooldownMs: 1000 });
  await reg.run('h', async () => ({ status: 503 }), failed);
  assert.equal(reg.state('h'), 'open');
  clock.t += 1001;
  let arrivals = 0;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const probe = async () => { arrivals += 1; await held; return { status: 200 }; };
  const outcome = (run) => run.then(() => 'ok', (error) => (error.code === 'CIRCUIT_OPEN' ? 'refused' : Promise.reject(error)));
  const runs = Array.from({ length: 4 }, () => outcome(reg.run('h', probe, failed)));
  for (let i = 0; i < 20 && arrivals === 0; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(arrivals, 1, 'os outros 3 são recusados antes de bater no provedor');
  release();
  const results = await Promise.all(runs);
  assert.deepEqual([arrivals, results.filter((r) => r === 'ok').length, results.filter((r) => r === 'refused').length], [1, 1, 3]);
  assert.equal(reg.state('h'), 'closed', 'a sonda que passou fecha o disjuntor');
});

test('disjuntor: um throw conta como falha e os hosts são isolados', async () => {
  const reg = governorRegistry({ capacity: 1000, refillPerSec: 1000, maxConcurrent: 10, failureThreshold: 1, cooldownMs: 1000 });
  await assert.rejects(() => reg.run('a', async () => { throw new Error('rede'); }), /rede/);
  assert.equal(reg.state('a'), 'open');
  assert.equal(reg.state('b'), 'closed', 'o host sadio segue fechado');
});
