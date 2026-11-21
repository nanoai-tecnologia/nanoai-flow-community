import os from 'node:os';
import path from 'node:path';
import { readProject } from './config.js';
import { listCommands } from './commands.js';
import { readRuns, runStats } from './runs.js';
import { resolveSlotsDir, acquireSlot } from './slots.js';
import { resourcesConfig, memPerHeavy } from './capacity.js';
import { slotTotal } from './capacity-formula.js';
import { progress } from './progress.js';
import { instantCpuBusy } from './cpu-reading.js';

// Glue between the runner and the semaphore. A command marked `heavy: true`
// takes a slot before running; everything else runs as before.
//
// A child of a slot holder inherits NANO_SLOT_HELD and does not queue again:
// `check` holding a slot for `coverage`, whose suite runs `nanoctl` again, would
// otherwise wait for itself until the queue timed out.

export const SLOT_ENV = 'NANO_SLOT_HELD';
const MB = 1024 * 1024;
const PROGRESS_EVERY_MS = 5000;
const GRACE_MS = 60000;

function waitReporter(name) {
  let last = 0;
  return ({ busy, total, holders, queuedMs }) => {
    if (queuedMs - last < PROGRESS_EVERY_MS && last !== 0) return;
    last = Math.max(queuedMs, 1);
    const who = holders.map((holder) => `${holder.command}@${holder.project} ${holder.sinceS} s`).join(', ');
    progress(`⧗ ${name}: aguardando vaga (${busy}/${total} ocupadas: ${who})`);
  };
}

async function totalFor(root, config, dir) {
  const costs = runStats(await readRuns(root));
  const catalog = await listCommands(root).catch(() => ({}));
  const commands = Object.fromEntries(Object.entries(costs).map(([name, stats]) => [name, { ...stats, heavy: Boolean(catalog[name]?.heavy) }]));
  const memPerHeavyMb = memPerHeavy(commands, config);
  return async (busyWeight) => slotTotal({ totalMb: os.totalmem() / MB, freeMb: os.freemem() / MB, cores: os.cpus().length, busyWeight, busyPct: await instantCpuBusy(dir).catch(() => null), config, memPerHeavyMb });
}

export function queueTimeoutMessage(seconds, holders) {
  const who = holders.map((holder) => `${holder.command} (${holder.project}, ${holder.sinceS} s)`).join(', ') || 'ninguém visível';
  return `fila de comandos pesados esgotada após ${seconds} s; vagas ocupadas por: ${who}`;
}

/**
 * Takes the slot of a heavy command. Returns `{ env, report, release }`, or
 * `{ expired }` with the result to hand back when the queue timed out.
 */
export async function takeSlot(root, name, command, timeoutSeconds) {
  if (process.env[SLOT_ENV]) return { env: {}, report: { slot: { inherited: true } }, release: async () => {} };
  const config = resourcesConfig(await readProject(root).catch(() => null));
  const queueSeconds = typeof config.queue_timeout_seconds === 'number' ? config.queue_timeout_seconds : 600;
  const dir = resolveSlotsDir(config.slots_dir);
  const slot = await acquireSlot(dir, {
    command: name, project: path.basename(path.resolve(root)), weight: Math.max(1, Number(command.weight) || 1),
    ttlMs: timeoutSeconds * 1000 + GRACE_MS, timeoutMs: queueSeconds * 1000, total: await totalFor(root, config, dir), onWait: waitReporter(name)
  });
  if (slot.degraded) {
    progress(`⚠ semáforo indisponível: ${slot.reason}; executando sem fila`);
    return { env: {}, report: { slot: { degraded: true, reason: slot.reason } }, release: slot.release };
  }
  if (!slot.granted) return { expired: { command: command.command, ok: false, code: null, queuedMs: slot.queuedMs, error: queueTimeoutMessage(queueSeconds, slot.holders), slot: { waited: true, holders: slot.holders.length } } };
  return { env: { [SLOT_ENV]: slot.id }, report: { queuedMs: slot.queuedMs, slot: { waited: slot.waited, holders: slot.holders } }, release: slot.release };
}
