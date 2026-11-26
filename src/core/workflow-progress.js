// Whether a state or column of the board means work in progress. The configured
// doing states count, and so does any column the workflow sequence places after
// the first doing column and before the first done one (Review, QA): the accept
// protocol itself moves the card there (eval, spec 007: `started-not-in-doing`
// on Review in 10 runs, the agent moving the card back to Doing to pass).

const lower = (value) => String(value ?? '').toLowerCase();

export function inProgress(workflow, value) {
  const name = lower(value);
  if (!name) return false;
  if (workflow.doingStates.includes(name)) return true;
  const sequence = workflow.sequence.map(lower);
  const at = sequence.indexOf(name);
  const start = sequence.findIndex((column) => workflow.doingStates.includes(column));
  const end = sequence.findIndex((column) => workflow.doneStates.includes(column));
  // Without a done column there is no "between": Released or Archived after
  // Doing is not work in progress.
  return at > -1 && start > -1 && end > start && at > start && at < end;
}
