import { call } from './modules.js';

// Remote SCM reads; JSON on stdout, never a secret. Exit 1 when a section failed.
const ROUTES = { 'scm status': ['scmStatus', 'scmStatus'], 'change-request status': ['scmRead', 'changeRequestStatus'], 'ci status': ['scmRead', 'ciStatus'], 'review comments': ['scmRead', 'reviewComments'] };

const failed = (report) => ['changeRequests', 'ci', 'review'].some((key) => report[key]?.error) || (report.providers ?? []).some((item) => item.error);

const number = (value) => (Number.isFinite(Number(value)) ? Number(value) : undefined);

// Spec 008, F8: `nanoctl scm wait --for ci` blocks on the host until the target
// is terminal/changed/deadline, then prints the delta — the agent does not loop.
async function runWait(root, args) {
  const report = await call('scmWait', 'scmWait', root, { for: args.for ?? 'ci', provider: args.provider, branch: args.branch, id: args.id, since: args.since, deadlineMs: number(args['deadline-ms']), intervalMs: number(args['interval-ms']) });
  console.log(JSON.stringify(report, null, 2));
  if (!report.changed) process.exitCode = 1;
  return report;
}

export async function runScm(root, cmd, sub, args) {
  if (cmd === 'scm' && sub === 'wait') return runWait(root, args);
  const route = ROUTES[`${cmd} ${sub}`];
  if (!route) return undefined;
  const report = await call(...route, root, { provider: args.provider, branch: args.branch, id: args.id, logs: Boolean(args.logs) });
  console.log(JSON.stringify(report, null, 2));
  if (failed(report)) process.exitCode = 1;
  return report;
}
