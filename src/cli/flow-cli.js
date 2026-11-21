// Human side of `next` (ui-contract of spec 005): the JSON payload stays on
// stdout, unchanged for whoever parses it; the "Próximo:" line goes to stderr
// so a person sees where the flow goes without breaking `| jq`.

function hint(step) {
  if (!step) return null;
  const action = step.tool ? (step.cli || step.tool) : '(decisão humana)';
  return `Próximo: ${action}  — ${step.why}`;
}

export function printFlow(result, isOk, args = {}) {
  console.log(JSON.stringify(result, null, 2));
  const line = args.json ? null : hint(result?.next?.[0]);
  if (line) console.error(line);
  if (!isOk(result)) process.exitCode = 1;
  return result;
}

export function flowArgs(args) {
  return {
    detail: args.detail ?? 'full',
    issue: args.issue,
    ciRound: Boolean(args['ci-round'])
  };
}
