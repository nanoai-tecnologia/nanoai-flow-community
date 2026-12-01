// Receipt `autonomy` (spec 007, RF-A7-2), computed from the event log of the
// issue in .nano/state/flow.json:
// - humanSteps: `tool: null` steps `next` handed out for the issue;
// - unattendedMaxS: longest stretch without a human step, from the first event
//   of the issue to the first human step, between human steps, and from the
//   last one to `now` (the receipt);
// - gateFailures: failed gates per name, infra failures left out (RF-A7-1);
// - checks: checks run on the issue;
// - questions / abort: see below (spec 007, RF-B6-4, RF-B3-6).

const seconds = (ms) => Math.round(ms / 1000);

function unattendedMaxS(events, now) {
  const marks = [events[0]?.at, ...events.filter((event) => event.type === 'human').map((event) => event.at), now]
    .map((at) => Date.parse(at)).filter(Number.isFinite);
  let longest = 0;
  for (let i = 1; i < marks.length; i += 1) longest = Math.max(longest, marks[i] - marks[i - 1]);
  return seconds(longest);
}

function gateFailures(events) {
  const counts = {};
  for (const event of events.filter((item) => item.type === 'check')) {
    for (const gate of event.failed ?? []) counts[gate] = (counts[gate] ?? 0) + 1;
  }
  return counts;
}

// Spec 007 B6/B3: questions the start asked (distinct ids over the issue) and
// the last abort. Present only when they happened, so older receipts compare.
function questions(events) {
  const batches = events.filter((event) => event.type === 'start' && event.questions).map((event) => event.questions);
  if (!batches.length) return null;
  const distinct = (key) => new Set(batches.flatMap((batch) => batch[key] ?? [])).size;
  return { blocking: distinct('blocking'), advisory: distinct('advisory') };
}

function lastAbort(events) {
  const abort = events.filter((event) => event.type === 'abort').at(-1);
  return abort ? { reason: abort.reason, criteria: abort.criteria ?? [], at: abort.at } : null;
}

// Remote publications (a PR opened or reused on the SCM), as recorded by scm.js.
const published = (events) => events.filter((event) => event.type === 'publish').map(({ type, ...event }) => event);

export function autonomyOf(entry = {}, now = new Date().toISOString()) {
  const events = Array.isArray(entry.events) ? entry.events : [];
  const asked = questions(events);
  const abort = lastAbort(events);
  const publications = published(events);
  return {
    humanSteps: events.filter((event) => event.type === 'human').length,
    unattendedMaxS: events.length ? unattendedMaxS(events, now) : 0,
    gateFailures: gateFailures(events),
    checks: entry.checks ?? 0,
    ...(entry.eventsDropped ? { partial: true } : {}),
    ...(asked ? { questions: asked } : {}),
    ...(abort ? { abort } : {}),
    ...(publications.length ? { published: publications } : {})
  };
}
