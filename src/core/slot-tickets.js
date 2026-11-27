import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { randomBytes } from 'node:crypto';

// FIFO order for the heavy-command semaphore (spec 006, M1 follow-up). A waiter
// that finds no room leaves a ticket named by its arrival time; a free slot goes
// only to a caller with no live ticket ahead of it, so a newcomer never jumps
// the queue. The waiter touches its ticket on every poll: a ticket idle for
// STALE_MS, or whose PID is dead on this host, is an orphan and is removed.
// Any error here means "no queue order" (fail-open), never "no run".

const STALE_MS = 15000;
const EXT = '.ticket';

/** Writes the caller's ticket; call it under the slots lock. */
export async function writeTicket(dir) {
  const name = `${String(Date.now()).padStart(15, '0')}-${process.pid}-${randomBytes(4).toString('hex')}${EXT}`;
  const file = path.join(dir, name);
  await fs.writeFile(file, JSON.stringify({ pid: process.pid, host: os.hostname() }));
  return { name, file };
}

async function isLive(file, isOrphan) {
  try {
    const [stat, body] = await Promise.all([fs.stat(file), fs.readFile(file, 'utf8')]);
    if (!isOrphan({ ...JSON.parse(body), expiresAt: stat.mtimeMs + STALE_MS })) return true;
  } catch {
    // Unreadable or gone: an orphan.
  }
  await fs.rm(file, { force: true }).catch(() => {});
  return false;
}

/** Live tickets queued before `mine` (every live ticket when the caller has none). */
export async function ticketsAhead(dir, mine, isOrphan) {
  try {
    const names = (await fs.readdir(dir)).filter((name) => name.endsWith(EXT) && (!mine || name < mine));
    let ahead = 0;
    for (const name of names) if (await isLive(path.join(dir, name), isOrphan)) ahead += 1;
    return ahead;
  } catch {
    return 0;
  }
}

export async function touchTicket(ticket) {
  const now = new Date();
  if (ticket) await fs.utimes(ticket.file, now, now).catch(() => {});
}

export async function dropTicket(ticket) {
  if (ticket) await fs.rm(ticket.file, { force: true }).catch(() => {});
}
