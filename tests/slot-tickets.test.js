import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir, hostname } from 'node:os';
import path from 'node:path';
import { acquireSlot } from '../src/core/slots.js';

// Spec 006 (M1 follow-up): the heavy-command queue serves waiters in arrival
// order. A ticket marks a waiter; orphan tickets never block; fail-open stays.

const slotsDir = () => mkdtemp(path.join(tmpdir(), 'nano-tickets-'));
const tickets = async (dir) => (await readdir(dir)).filter((name) => name.endsWith('.ticket'));
const ticket = (dir, name, pid = process.pid) => writeFile(path.join(dir, `${name}.ticket`), JSON.stringify({ pid, host: hostname() }));

async function until(condition, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('condição não atingida');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('FIFO: quem chega com vaga livre não fura a fila de um ticket vivo', async () => {
  const dir = await slotsDir();
  await ticket(dir, '000000000000001-1-aa');
  const blocked = await acquireSlot(dir, { command: 'test', total: 2, timeoutMs: 300 });
  assert.equal(blocked.granted, false, 'ticket vivo à frente segura a vaga');
  assert.deepEqual(await tickets(dir), ['000000000000001-1-aa.ticket'], 'o ticket de quem desistiu sai');
  await rm(path.join(dir, '000000000000001-1-aa.ticket'));
  const slot = await acquireSlot(dir, { command: 'test', total: 2, timeoutMs: 300 });
  assert.equal(slot.granted, true);
  await slot.release();
});

test('FIFO: ticket órfão (PID morto ou parado há muito) não bloqueia e é removido', async () => {
  const dir = await slotsDir();
  await ticket(dir, '000000000000001-1-dead', 2 ** 30);
  await ticket(dir, '000000000000002-1-idle');
  const old = new Date(Date.now() - 60000);
  await utimes(path.join(dir, '000000000000002-1-idle.ticket'), old, old);
  const slot = await acquireSlot(dir, { command: 'test', total: 1, timeoutMs: 300 });
  assert.equal(slot.granted, true);
  assert.deepEqual(await tickets(dir), []);
  await slot.release();
});

test('FIFO: com 1 vaga ocupada, a vaga liberada vai para quem chegou primeiro', async () => {
  const dir = await slotsDir();
  const holder = await acquireSlot(dir, { command: 'a', total: 1 });
  let firstDone = false;
  let secondDone = false;
  const first = acquireSlot(dir, { command: 'b', total: 1, timeoutMs: 20000 }).then((slot) => { firstDone = true; return slot; });
  await until(async () => (await tickets(dir)).length === 1);
  const second = acquireSlot(dir, { command: 'c', total: 1, timeoutMs: 20000 }).then((slot) => { secondDone = true; return slot; });
  await until(async () => (await tickets(dir)).length === 2);
  await holder.release();
  const granted = await first;
  assert.equal(granted.granted, true);
  assert.equal(secondDone, false, 'o segundo espera o primeiro');
  await granted.release();
  const last = await second;
  assert.equal(last.granted, true);
  assert.equal(firstDone, true);
  await last.release();
  assert.deepEqual(await tickets(dir), [], 'nenhum ticket sobra');
});
