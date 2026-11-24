import os from 'node:os';
import { reserveFor } from './capacity-formula.js';
import { resolveSlotsDir, slotStatus } from './slots.js';

// Load-aware command deadline. A fixed `timeout_seconds` fails a healthy suite
// when the machine is saturated by other sessions: the same run that takes
// 5 min alone takes 20 min next to four other suites. The deadline therefore
// stretches — only for load that comes from OUTSIDE the command, and never
// past a hard cap.
//
// When the deadline is reached the window that just ended is judged:
// - another session's heavy command holds a slot of the semaphore, or
// - free memory was below the reserve when the command started AND still is
//   (pressure the command did not cause: its own use cannot lower the reading
//   taken before it ran).
// Either → one more window (25% of the base timeout). Neither → the command
// times out as before, so a hung command still dies at the base timeout.
// CPU is NOT a signal: the command's own load saturates it (a suite running
// one process per core), and telling own from outside CPU would mean a
// per-window WMI/ps snapshot that still misses short-lived children.
// Cap: `timeout_stretch_max` × the base (default 3; 1 turns stretching off).

const MB = 1024 * 1024;
export const STRETCH_DEFAULTS = { stretchMax: 3, windowFraction: 0.25 };

const positive = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

export function stretchPolicy(config = {}) {
  return { stretchMax: Math.max(1, positive(config.timeout_stretch_max, STRETCH_DEFAULTS.stretchMax)) };
}

const below = (value, limit) => typeof value === 'number' && typeof limit === 'number' && value < limit;

/** Pure: why the window counts as loaded from outside (empty list → it does not). */
export function loadReasons(sample) {
  const reasons = [];
  if (sample.othersHeavy > 0) reasons.push(`${sample.othersHeavy} comando(s) pesado(s) de outras sessões`);
  if (below(sample.freeAtStartMb, sample.reserveMb) && below(sample.freeMb, sample.reserveMb)) {
    reasons.push(`memória livre ${sample.freeMb} MB < reserva ${sample.reserveMb} MB desde o início`);
  }
  return reasons;
}

/**
 * Pure planner. `firstMs` arms the timer; `extend(elapsedMs, reasons)` answers
 * how much longer to wait (0 = time out now) and keeps the log of extensions.
 */
export function planDeadline(baseSeconds, policy) {
  const baseMs = baseSeconds * 1000;
  const maxMs = baseMs * policy.stretchMax;
  const windowMs = Math.max(250, Math.round(baseMs * STRETCH_DEFAULTS.windowFraction));
  const extensions = [];
  return {
    firstMs: baseMs,
    maxMs,
    extensions,
    extend(elapsedMs, reasons) {
      const room = maxMs - elapsedMs;
      if (!reasons.length || room <= 0) return 0;
      const extraMs = Math.min(windowMs, room);
      extensions.push({ atS: Math.round(elapsedMs / 100) / 10, extraS: Math.round(extraMs / 100) / 10, reasons });
      return extraMs;
    }
  };
}

const freeMb = () => Math.round(os.freemem() / MB);

/**
 * Live probe of the machine for one window, created right before the command
 * runs (that is the "start" reading). `ownSlots` are the slot ids of this run
 * and of its ancestors, so they never count as another session's command.
 * Every reading degrades to "unknown" instead of failing.
 */
export function machineProbe(config = {}, ownSlots = []) {
  const freeAtStartMb = freeMb();
  const reserveMb = reserveFor(Math.round(os.totalmem() / MB));
  return async () => {
    const slots = await slotStatus(resolveSlotsDir(config.slots_dir), ownSlots).catch(() => ({ busy: 0 }));
    return { freeAtStartMb, freeMb: freeMb(), reserveMb, othersHeavy: slots.busy };
  };
}

/** Deadline wired to a probe: `{ firstMs, maxMs, extensions, next(elapsedMs) }`. */
export function loadAwareDeadline(baseSeconds, config = {}, probe = machineProbe(config)) {
  const policy = stretchPolicy(config);
  const plan = planDeadline(baseSeconds, policy);
  return {
    ...plan,
    async next(elapsedMs) {
      if (policy.stretchMax <= 1) return 0;
      const sample = await probe().catch(() => ({}));
      return plan.extend(elapsedMs, loadReasons(sample));
    }
  };
}
