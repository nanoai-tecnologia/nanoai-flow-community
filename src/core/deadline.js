import os from 'node:os';
import { busyBetween } from './cpu-reading.js';
import { reserveFor } from './capacity-formula.js';
import { resolveSlotsDir, slotStatus } from './slots.js';

// Load-aware command deadline. A fixed `timeout_seconds` fails a healthy suite
// when the machine is saturated by other sessions: the same run that takes
// 5 min alone takes 20 min next to four other suites. The deadline therefore
// stretches — only while the machine is loaded, and never past a hard cap.
//
// When the deadline is reached the window that just ended is judged:
// - CPU busy ≥ `timeout_busy_pct` (default 85) over the whole window, or
// - free memory below the reserve (the machine is paging), or
// - another heavy command holding a slot of the cross-session semaphore.
// Any of them → one more window (25% of the base timeout). None → the command
// times out as before. A hung command does not load the machine, so it still
// dies at the base timeout; a slow one on a busy machine gets up to
// `timeout_stretch_max` × the base (default 3; 1 turns stretching off).

const MB = 1024 * 1024;
export const STRETCH_DEFAULTS = { stretchMax: 3, busyPct: 85, windowFraction: 0.25 };

const positive = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

export function stretchPolicy(config = {}) {
  return {
    stretchMax: Math.max(1, positive(config.timeout_stretch_max, STRETCH_DEFAULTS.stretchMax)),
    busyPct: Math.min(100, positive(config.timeout_busy_pct, STRETCH_DEFAULTS.busyPct))
  };
}

/** Pure: why the window counts as loaded (empty list → not loaded). */
export function loadReasons(sample, policy) {
  const reasons = [];
  if (typeof sample.busyPct === 'number' && sample.busyPct >= policy.busyPct) reasons.push(`CPU ${sample.busyPct}%`);
  if (typeof sample.freeMb === 'number' && typeof sample.reserveMb === 'number' && sample.freeMb < sample.reserveMb) reasons.push(`memória livre ${sample.freeMb} MB < reserva ${sample.reserveMb} MB`);
  if (sample.othersHeavy > 0) reasons.push(`${sample.othersHeavy} comando(s) pesado(s) de outras sessões`);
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

function cpuTotals(read = os.cpus) {
  return read().reduce((acc, cpu) => ({
    idle: acc.idle + cpu.times.idle,
    total: acc.total + Object.values(cpu.times).reduce((sum, value) => sum + value, 0)
  }), { idle: 0, total: 0 });
}

/**
 * Live probe of the machine for one window. `ownSlots` are the slot ids of this
 * run and of its ancestors, so they never count as "another heavy command".
 * Every reading degrades to "unknown" instead of failing.
 */
export function machineProbe(config = {}, ownSlots = []) {
  let previous = cpuTotals();
  return async () => {
    const current = cpuTotals();
    const busyPct = busyBetween(previous, current);
    previous = current;
    const totalMb = Math.round(os.totalmem() / MB);
    const slots = await slotStatus(resolveSlotsDir(config.slots_dir), ownSlots).catch(() => ({ busy: 0 }));
    return { busyPct, freeMb: Math.round(os.freemem() / MB), reserveMb: reserveFor(totalMb), othersHeavy: slots.busy };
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
      return plan.extend(elapsedMs, loadReasons(sample, policy));
    }
  };
}
