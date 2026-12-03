// Per-host resilience governor for the SCM client (umbrella ADR 0013, consume
// side): a token-bucket rate budget, a concurrency semaphore and a circuit
// breaker, one set per host. So a provider's rate limit is respected up front,
// simultaneous requests are capped, and a failing provider is left alone instead
// of hammered. It wraps each logical request (one retry loop = one unit): the
// breaker never sees retries, and a single write keeps a single slot.

const DEFAULTS = { capacity: 20, refillPerSec: 10, maxConcurrent: 6, failureThreshold: 5, cooldownMs: 30000 };
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Proactive rate ceiling: tokens refill over time and `take` waits for one, so
// bursts are allowed up to capacity and the steady rate stays under refillPerSec.
function tokenBucket({ capacity, refillPerSec, now, sleep }) {
  let tokens = capacity;
  let last = now();
  async function take() {
    for (;;) {
      const at = now();
      tokens = Math.min(capacity, tokens + ((at - last) / 1000) * refillPerSec);
      last = at;
      if (tokens >= 1) { tokens -= 1; return; }
      await sleep(Math.ceil(((1 - tokens) / refillPerSec) * 1000));
    }
  }
  return { take };
}

// At most `max` logical requests in flight to the host; the rest queue and take
// a freed slot in order. The slot is handed straight to the next waiter, so the
// in-flight count never dips below the ceiling while anyone is waiting.
function semaphore(max) {
  let active = 0;
  const waiters = [];
  function acquire() {
    if (active < max) { active += 1; return Promise.resolve(); }
    return new Promise((resolve) => waiters.push(resolve));
  }
  function release() {
    const next = waiters.shift();
    if (next) next(); else active -= 1;
  }
  return { acquire, release };
}

// Closed → open after `failureThreshold` consecutive failures; open refuses fast
// until `cooldownMs` passes, then half-open lets one probe decide: a success
// closes it, a failure reopens it. A non-failure result resets the streak.
function breaker({ failureThreshold, cooldownMs, now }) {
  let fails = 0;
  let state = 'closed';
  let openedAt = 0;
  function check() {
    if (state !== 'open') return;
    if (now() - openedAt < cooldownMs) throw Object.assign(new Error('circuit open'), { code: 'CIRCUIT_OPEN' });
    state = 'half-open';
  }
  const onSuccess = () => { fails = 0; state = 'closed'; };
  function onFailure() {
    fails += 1;
    if (state === 'half-open' || fails >= failureThreshold) { state = 'open'; openedAt = now(); }
  }
  return { check, onSuccess, onFailure, state: () => state };
}

// Runs fn and teaches the breaker: a throw is always a failure, a resolved
// value is one only when `failed` marks it (a retryable final status).
async function attempt(gate, fn, failed) {
  try {
    const result = await fn();
    if (failed?.(result)) gate.onFailure(); else gate.onSuccess();
    return result;
  } catch (error) {
    gate.onFailure();
    throw error;
  }
}

// One host's governor: breaker gate, then a rate token, then a concurrency slot
// that is always released.
function hostGovernor(opts) {
  const bucket = tokenBucket(opts);
  const slots = semaphore(opts.maxConcurrent);
  const gate = breaker(opts);
  async function run(fn, failed) {
    gate.check();
    await bucket.take();
    await slots.acquire();
    try { return await attempt(gate, fn, failed); } finally { slots.release(); }
  }
  return { run, state: gate.state };
}

/** A registry that lazily makes one governor per host; `run(host, fn, failed)`
 * routes to it and `state(host)` reports the breaker. Clock and sleep are
 * injectable for tests; defaults are provider-agnostic and conservative. */
export function governorRegistry(overrides = {}) {
  const opts = { ...DEFAULTS, ...overrides, now: overrides.now ?? Date.now, sleep: overrides.sleep ?? realSleep };
  const byHost = new Map();
  return {
    run(host, fn, failed) {
      let governor = byHost.get(host);
      if (!governor) { governor = hostGovernor(opts); byHost.set(host, governor); }
      return governor.run(fn, failed);
    },
    state: (host) => byHost.get(host)?.state() ?? 'closed'
  };
}

// Shared across every client in the process: a host's rate limit, concurrency
// and health are global, not per credential or per scmContext call.
export const sharedGovernor = governorRegistry();
