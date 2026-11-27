import { taskDiff } from './diff.js';
import { loadGraph, testsReaching } from './graph.js';
import { repairPlan, parseFailure, failureOutput } from './ci-repair.js';
import { priorFailures } from './failure-log.js';

// What `next` needs to know about a failed check beyond the result itself
// (spec 007, B7 and B8): the repair verdict of the first failed command gate
// and the prior issues its signature already sank. Gathered by the flow layer
// so the transition table in next.js stays pure.

async function scopeOf(root, base) {
  const diff = await taskDiff(root, base).catch(() => null);
  if (!diff) return { changed: null, reaching: [] };
  const changed = diff.files.map((file) => file.path.split('\\').join('/'));
  try {
    return { changed, reaching: testsReaching(await loadGraph(root), changed) };
  } catch {
    return { changed, reaching: [] };
  }
}

// Same tree, different verdict: the last full check of the issue passed on
// this exact state and this one failed. A fast or affected run that passed
// ran less, so it proves nothing about the full suite.
const flakyOn = (previous, result) => Boolean(result.stateId && previous?.stateId === result.stateId && previous.status === 'passed' && previous.full);

/** `{ repair?, history? }` for a failed check; `{}` when it passed. */
export async function failureContext(root, { issue, result, previous, base, escalateAfter }) {
  const failed = (result.checks ?? []).filter((check) => check.status === 'failed');
  if (!failed.length) return {};
  const command = failed.find((check) => check.failureClass && check.result);
  // The diff and the import graph only matter when the output names a location.
  const located = command && parseFailure(failureOutput(command), root).locations.length > 0;
  const scope = located ? await scopeOf(root, base) : { changed: null, reaching: [] };
  const repair = command ? repairPlan(command, { root, ...scope, flaky: flakyOn(previous, result) }) : null;
  const history = await priorFailures(root, { issue, result, escalateAfter });
  return { ...(repair ? { repair: { ...repair, gate: command.name, ...(command.untrusted ? { untrusted: true } : {}) } } : {}), ...(history ? { history } : {}) };
}
