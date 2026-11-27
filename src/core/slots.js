import os from 'node:os';
import path from 'node:path';
import { promises as fs, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dropTicket, ticketsAhead, touchTicket, writeTicket } from './slot-tickets.js';

// Cross-session semaphore for heavy commands (spec 006, RF-06..RF-08).
//
// The slots live in a directory of the USER, not of the project: two worktrees
// or two projects on the same machine compete for the same CPU and memory, so
// they must see the same slots. A slot is one file holding PID, host, command,
// project and a deadline. A slot whose PID is dead (same host) or whose deadline
// passed is an orphan and is removed by whoever tries to acquire next.
//
// Check-and-create runs under a short directory lock (`mkdir` is atomic on every
// platform), otherwise two processes seeing the same free slot would both take
// it. Fail-open: a directory we cannot write degrades to "run without queue".

const LOCK_STALE_MS = 5000;
const LOCK_RETRY_MS = 20;
const LOCK_ATTEMPTS = 100;
const MAX_BACKOFF_MS = 2000;
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const held = new Set();

export function resolveSlotsDir(configured) {
  const raw = typeof configured === 'string' && configured.trim() ? configured.trim() : '~/.nano/slots';
  if (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(1));
  return path.resolve(raw);
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function isOrphan(slot, now = Date.now()) {
  if (!slot || typeof slot.pid !== 'number') return true;
  if (typeof slot.expiresAt === 'number' && slot.expiresAt < now) return true;
  return slot.host === os.hostname() && !pidAlive(slot.pid);
}

async function readSlotFiles(dir) {
  const names = (await fs.readdir(dir)).filter((name) => name.endsWith('.slot')).sort();
  const slots = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try { slots.push({ file, slot: JSON.parse(await fs.readFile(file, 'utf8')) }); } catch { slots.push({ file, slot: null }); }
  }
  return slots;
}

function holderView(slot, now = Date.now()) {
  return { command: slot.command, project: slot.project, weight: slot.weight ?? 1, sinceS: Math.max(0, Math.round((now - slot.since) / 1000)) };
}

// Read-only view for `capacity`: never deletes, so it is safe without the lock.
// `exclude` lists slot ids that belong to the caller (its own run, or the one an
// ancestor holds and passed down in NANO_SLOT_HELD).
export async function slotStatus(dir, exclude = []) {
  try {
    const live = (await readSlotFiles(dir)).filter((entry) => !isOrphan(entry.slot) && !exclude.includes(entry.slot.id));
    return { busy: live.reduce((sum, entry) => sum + (entry.slot.weight ?? 1), 0), holders: live.map((entry) => holderView(entry.slot)) };
  } catch {
    return { busy: 0, holders: [] };
  }
}

async function takeLock(dir) {
  const lock = path.join(dir, '.lock');
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt += 1) {
    try {
      await fs.mkdir(lock);
      return async () => { await fs.rm(lock, { recursive: true, force: true }); };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const stat = await fs.stat(lock).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > LOCK_STALE_MS) await fs.rm(lock, { recursive: true, force: true }).catch(() => {});
      await pause(LOCK_RETRY_MS);
    }
  }
  return null;
}

async function liveSlots(dir) {
  const live = [];
  for (const entry of await readSlotFiles(dir)) {
    if (isOrphan(entry.slot)) await fs.rm(entry.file, { force: true });
    else live.push(entry.slot);
  }
  return live;
}

async function writeSlot(dir, request) {
  const id = `${process.pid}-${randomBytes(4).toString('hex')}`;
  const now = Date.now();
  const slot = { id, pid: process.pid, host: os.hostname(), command: request.command, project: request.project, weight: request.weight, since: now, expiresAt: now + request.ttlMs };
  const file = path.join(dir, `${id}.slot`);
  await fs.writeFile(`${file}.tmp`, JSON.stringify(slot));
  await fs.rename(`${file}.tmp`, file);
  return { id, file };
}

// One attempt under the lock. A weight above the total still runs alone, so a
// big command is never starved by a small machine. Room goes to the oldest
// waiter that fits now (slot-tickets.js); a caller that must wait takes a ticket.
async function tryAcquire(dir, request, ticket) {
  const unlock = await takeLock(dir);
  if (!unlock) return { granted: null, ticket, holders: [], busy: 0, total: 1 };
  try {
    const live = await liveSlots(dir);
    const busy = live.reduce((sum, slot) => sum + (slot.weight ?? 1), 0);
    const total = Math.max(1, await request.total(busy));
    const room = (weight) => busy === 0 || busy + weight <= total;
    const fits = room(request.weight) && !(await ticketsAhead(dir, ticket?.name, isOrphan)).some(room);
    const granted = fits ? await writeSlot(dir, request) : null;
    const queued = granted || ticket ? ticket : await writeTicket(dir, request.weight).catch(() => null);
    return { granted, ticket: queued, holders: live.map((slot) => holderView(slot)), busy, total };
  } finally {
    await unlock();
  }
}

function releaseAllSync() {
  for (const file of held) {
    try { unlinkSync(file); } catch { /* already gone */ }
  }
  held.clear();
}

function onSignal(signal) {
  releaseAllSync();
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

function track(file) {
  if (!held.size) {
    process.once('exit', releaseAllSync);
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
  }
  held.add(file);
  return async () => {
    held.delete(file);
    await fs.rm(file, { force: true }).catch(() => {});
    if (!held.size) {
      process.removeListener('exit', releaseAllSync);
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
    }
  };
}

async function prepare(dir) {
  try {
    await fs.mkdir(dir, { recursive: true });
    const probe = path.join(dir, `.probe-${process.pid}`);
    await fs.writeFile(probe, '');
    await fs.rm(probe, { force: true });
    return null;
  } catch (error) {
    return `${error.code ?? 'erro'}: diretório de vagas não gravável`;
  }
}

function normalized(request) {
  const total = typeof request.total === 'function' ? request.total : () => request.total ?? 1;
  return { weight: 1, ttlMs: 600000, timeoutMs: 600000, ...request, total };
}

/**
 * Acquires a heavy-command slot. Resolves to one of:
 * - `{ granted: true, queuedMs, waited, holders, id, release }`
 * - `{ granted: false, queuedMs, holders }` when the queue timed out
 * - `{ degraded: true, reason, release }` when the directory is not usable
 */
export async function acquireSlot(dir, raw) {
  const request = normalized(raw);
  const reason = await prepare(dir);
  if (reason) return { degraded: true, reason, release: async () => {} };
  const queue = { ticket: null };
  try {
    return await waitForSlot(dir, request, queue);
  } finally {
    await dropTicket(queue.ticket);
  }
}

async function waitForSlot(dir, request, queue) {
  const started = Date.now();
  let delay = 100;
  for (let waited = false; ; waited = true) {
    const attempt = await tryAcquire(dir, request, queue.ticket).catch((error) => ({ error }));
    if (attempt.error) return { degraded: true, reason: attempt.error.message, release: async () => {} };
    queue.ticket = attempt.ticket;
    const queuedMs = Date.now() - started;
    if (attempt.granted) return { granted: true, id: attempt.granted.id, queuedMs, waited, holders: attempt.holders.length, release: track(attempt.granted.file) };
    if (queuedMs >= request.timeoutMs) return { granted: false, queuedMs, holders: attempt.holders };
    request.onWait?.({ busy: attempt.busy, total: attempt.total, holders: attempt.holders, queuedMs });
    await pause(Math.min(delay, Math.max(10, request.timeoutMs - queuedMs)));
    await touchTicket(queue.ticket);
    delay = Math.min(delay * 2, MAX_BACKOFF_MS);
  }
}
