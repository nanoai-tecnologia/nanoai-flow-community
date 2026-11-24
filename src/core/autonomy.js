// Receipt `autonomy` (spec 007, RF-A7-2), computed from the event log of the
// issue in .nano/state/flow.json:
// - humanSteps: `tool: null` steps `next` handed out for the issue;
// - unattendedMaxS: longest stretch without a human step, from the first event
//   of the issue to the first human step, between human steps, and from the
//   last one to `now` (the receipt);
// - gateFailures: failed gates per name, infra failures left out (RF-A7-1);
// - checks: checks run on the issue.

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

export function autonomyOf(entry = {}, now = new Date().toISOString()) {
  const events = Array.isArray(entry.events) ? entry.events : [];
  return {
    humanSteps: events.filter((event) => event.type === 'human').length,
    unattendedMaxS: events.length ? unattendedMaxS(events, now) : 0,
    gateFailures: gateFailures(events),
    checks: entry.checks ?? 0,
    ...(entry.eventsDropped ? { partial: true } : {})
  };
}
