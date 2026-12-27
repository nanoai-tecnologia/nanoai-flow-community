import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';

// Arrival order for the heavy-command semaphore (spec 006, M1 follow-up). A
// waiter that finds no room leaves a ticket named by its arrival time, with its
// weight; slots.js gives room to a newcomer only when no live ticket ahead of
// it fits now (backfill: a heavy waiter that does not fit holds nobody back).
// The waiter touches its ticket on every poll. Only a dead ticket is removed:
// dead PID on this host, idle for STALE_MS, or invalid JSON idle as long. Any
// error here means "no queue order" (fail-open), never "no run".

const STALE_MS = 15000;
const EXT = '.ticket';
const BUSY = ['EBUSY', 'EPERM'];
const READ_ATTEMPTS = 3;
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Writes the caller's ticket; call it under the slots lock. `command`, `project`
 * and `since` only tell a reader (the panel) who waits: the queue ignores them.
 */
export async function writeTicket(dir, { weight = 1, command, project } = {}) {
  const since = Date.now();
  const name = `${String(since).padStart(15, '0')}-${process.pid}-${randomBytes(4).toString('hex')}${EXT}`;
  const file = path.join(dir, name);
  await fs.writeFile(file, JSON.stringify({ pid: process.pid, host: os.hostname(), weight, command, project, since }));
  return { name, file };
}

// A file busy on Windows (EBUSY/EPERM while scanned or written) is read again.
async function readTicket(file) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const [stat, body] = await Promise.all([fs.stat(file), fs.readFile(file, 'utf8')]);
      return { stat, body };
    } catch (error) {
      if (!BUSY.includes(error.code) || attempt >= READ_ATTEMPTS) throw error;
      await pause(20);
    }
  }
}

function parsed(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

// Weight of a live ticket, or null. A ticket gone (ENOENT) or still busy is
// skipped, never removed.
async function liveWeight(file, isOrphan) {
  const read = await readTicket(file).catch(() => null);
  if (!read) return null;
  const ticket = parsed(read.body);
  const expiresAt = read.stat.mtimeMs + STALE_MS;
  const dead = ticket ? isOrphan({ ...ticket, expiresAt }) : expiresAt < Date.now();
  if (!dead) return Number(ticket?.weight) || 1;
  await fs.rm(file, { force: true }).catch(() => {});
  return null;
}

/** Weights of the live tickets queued before `mine` (all of them when the caller has none). */
export async function ticketsAhead(dir, mine, isOrphan) {
  try {
    const names = (await fs.readdir(dir)).filter((name) => name.endsWith(EXT) && (!mine || name < mine));
    const weights = [];
    for (const name of names) {
      const weight = await liveWeight(path.join(dir, name), isOrphan);
      if (weight !== null) weights.push(weight);
    }
    return weights;
  } catch {
    return [];
  }
}

export async function touchTicket(ticket) {
  const now = new Date();
  if (ticket) await fs.utimes(ticket.file, now, now).catch(() => {});
}

export async function dropTicket(ticket) {
  if (ticket) await fs.rm(ticket.file, { force: true }).catch(() => {});
}
