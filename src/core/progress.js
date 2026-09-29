// Step visibility for the gate. Without it, `nanoctl check` stays silent until
// the end (stdout only carries the final JSON) and a slow step looks like a hang.
// Emits to stderr (keeps stdout JSON clean) one line when each step starts and
// another when it ends, with duration and status. Silence with NANO_QUIET=1 (or
// NANO_PROGRESS=0) when another process consumes stdout.

function silenced() {
  return process.env.NANO_QUIET === '1' || process.env.NANO_PROGRESS === '0';
}

export function progress(line) {
  if (!silenced()) process.stderr.write(`${line}\n`);
}

/** Marks the start of a step; returns the instant to measure its duration. */
export function stepStart(name) {
  progress(`▶ ${name}`);
  return Date.now();
}

/** Marks the end of a step, with status and duration since `startedAt`. */
export function stepEnd(name, ok, startedAt) {
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  progress(`${ok ? '✔' : '✘'} ${name} (${seconds}s)`);
}
