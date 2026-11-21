import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';

// CPU load for the semaphore WITHOUT a sampling pause. `os.cpus()` times are
// cumulative since boot, so the delta against the last reading any session
// stored in the slots directory is a real busy percentage — as long as that
// reading is neither too fresh (noise) nor too old (no longer "now"). Outside
// that window the answer is null and the caller decides without CPU.

const MIN_AGE_MS = 200;
const MAX_AGE_MS = 60000;

function totals(cpus = os.cpus()) {
  return cpus.reduce((acc, cpu) => ({
    idle: acc.idle + cpu.times.idle,
    total: acc.total + Object.values(cpu.times).reduce((sum, value) => sum + value, 0)
  }), { idle: 0, total: 0 });
}

export function busyBetween(previous, current) {
  const total = current.total - previous.total;
  if (total <= 0) return null;
  return Math.min(100, Math.max(0, Math.round(100 * (1 - (current.idle - previous.idle) / total))));
}

/** Busy % since the stored reading, or null; always stores the new reading. */
export async function instantCpuBusy(dir, now = Date.now(), read = os.cpus) {
  const file = path.join(dir, 'cpu.json');
  const current = { at: now, ...totals(read()) };
  let busy = null;
  try {
    const previous = JSON.parse(await fs.readFile(file, 'utf8'));
    const age = now - previous.at;
    if (age >= MIN_AGE_MS && age <= MAX_AGE_MS) busy = busyBetween(previous, current);
    if (age < MIN_AGE_MS) return busy;
  } catch {
    // No previous reading yet: this one becomes the reference.
  }
  await fs.writeFile(file, JSON.stringify(current)).catch(() => {});
  return busy;
}
