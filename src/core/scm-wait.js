import { createHash } from 'node:crypto';
import { ciStatus, changeRequestStatus, reviewComments } from './scm-read.js';

// Spec 008, F8: wait for a relevant SCM change without the agent polling in a
// loop. The wait runs on the host (CLI), reads the status, backs off and only
// returns when the state reaches a terminal point, when its digest changes, or
// at the deadline — so the agent spends one call, not a loop, and no tokens
// while nothing changes. Uses the resilient client (F8b); the conditional GET
// keeps a quiet poll cheap for the provider.

const MIN_INTERVAL = 5000;
const MAX_INTERVAL = 60000;
const DEADLINE = 30 * 60000;
const sha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

// Per target: how to read it, the slice that matters, when it is terminal
// (done, no point waiting), and the digest that marks "something changed".
const TARGET = {
  ci: {
    read: ciStatus, pick: (report) => report.ci,
    terminal: (ci) => Boolean(ci?.state) && ci.state !== 'pending',
    digest: (ci) => sha([ci?.state ?? null, ci?.sha ?? null, (ci?.jobs ?? []).map((job) => [job.name, job.state])])
  },
  'change-request': {
    read: changeRequestStatus, pick: (report) => report.changeRequests ?? [],
    terminal: (list) => list.some((cr) => cr.state === 'merged' || cr.state === 'closed'),
    digest: (list) => sha(list.map((cr) => [cr.id, cr.state, cr.reviewDecision ?? null]))
  },
  review: {
    read: reviewComments, pick: (report) => report.review ?? {},
    terminal: () => false,
    digest: (review) => sha(review)
  }
};

export const WAIT_TARGETS = Object.keys(TARGET);

function setup(opts, deps) {
  const now = deps.now ?? Date.now;
  return {
    now, sleep: deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    cap: opts.maxIntervalMs ?? MAX_INTERVAL, started: now(), deadline: now() + (opts.deadlineMs ?? DEADLINE),
    interval: opts.intervalMs ?? MIN_INTERVAL, baseline: opts.since ?? null
  };
}

/** Blocks until the target is terminal, its digest leaves `since`, or the
 * deadline; returns the delta plus how long and how many polls it took. */
export async function scmWait(root, opts = {}, deps = {}) {
  const target = TARGET[opts.for ?? 'ci'];
  if (!target) throw new Error(`nano_wait: alvo desconhecido "${opts.for}" (use ${WAIT_TARGETS.join(', ')})`);
  const s = setup(opts, deps);
  for (let polls = 1; ; polls += 1) {
    const slice = target.pick(await target.read(root, opts, deps));
    const digest = target.digest(slice);
    const done = (reason, changed) => ({ changed, reason, polls, waitedMs: s.now() - s.started, via: 'poll', for: opts.for ?? 'ci', digest, state: slice });
    if (target.terminal(slice)) return done('terminal', true);
    if (s.baseline !== null && digest !== s.baseline) return done('changed', true);
    if (s.baseline === null) s.baseline = digest;
    if (s.now() >= s.deadline) return done('deadline', false);
    await s.sleep(Math.min(s.interval, s.cap));
    s.interval = Math.min(s.interval * 2, s.cap);
  }
}
