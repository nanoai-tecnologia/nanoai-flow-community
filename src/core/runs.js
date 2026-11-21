import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';

// Execution history of the runner, in `.nano/cache/runs.jsonl` (outside git).
// It feeds the per-command cost that `capacity` reports (RF-03, RF-10): how long
// a command takes and how much free memory it eats while running. Writing is
// best effort — a read-only checkout never fails a command because of it.

const MB = 1024 * 1024;
const KEEP_LINES = 1000;
const MAX_BYTES = 512 * 1024;
const SAMPLE_MS = 1000;

export const runsFile = (root) => path.join(root, '.nano', 'cache', 'runs.jsonl');

export function freeMemoryMb() {
  return Math.round(os.freemem() / MB);
}

// Tracks the lowest free memory while a command runs: the before/after pair
// alone misses the peak, because the memory is given back when the child exits.
export function memoryWatch() {
  const before = freeMemoryMb();
  let lowest = before;
  const timer = setInterval(() => { lowest = Math.min(lowest, freeMemoryMb()); }, SAMPLE_MS);
  timer.unref?.();
  return () => {
    clearInterval(timer);
    const after = freeMemoryMb();
    return { freeBeforeMb: before, freeAfterMb: after, peakMb: Math.max(0, before - Math.min(lowest, after)) };
  };
}

async function trim(file) {
  const stat = await fs.stat(file);
  if (stat.size <= MAX_BYTES) return;
  const lines = (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean);
  await fs.writeFile(file, `${lines.slice(-KEEP_LINES).join('\n')}\n`);
}

export async function recordRun(root, entry) {
  const file = runsFile(root);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.appendFile(file, `${JSON.stringify(entry)}\n`);
    await trim(file);
  } catch {
    // Best effort: history is advice, never a reason to fail the command.
  }
}

export async function readRuns(root) {
  try {
    const text = await fs.readFile(runsFile(root), 'utf8');
    return text.split('\n').filter(Boolean).slice(-KEEP_LINES).flatMap((line) => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
  } catch {
    return [];
  }
}

// Nearest-rank percentile over an ascending list.
export function percentile(sorted, fraction) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

function commandStats(entries) {
  const seconds = entries.map((entry) => entry.ms / 1000).sort((a, b) => a - b);
  const memory = entries.map((entry) => entry.peakMb ?? 0).sort((a, b) => a - b);
  const round = (value) => Math.round(value * 10) / 10;
  return { runs: entries.length, p50s: round(percentile(seconds, 0.5)), p95s: round(percentile(seconds, 0.95)), memMb: percentile(memory, 0.95) };
}

export function runStats(entries) {
  const byCommand = new Map();
  for (const entry of entries) {
    if (typeof entry?.command !== 'string' || typeof entry.ms !== 'number') continue;
    byCommand.set(entry.command, [...(byCommand.get(entry.command) ?? []), entry]);
  }
  return Object.fromEntries([...byCommand.keys()].sort().map((name) => [name, commandStats(byCommand.get(name))]));
}
