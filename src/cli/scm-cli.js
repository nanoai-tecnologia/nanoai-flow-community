import { call } from './modules.js';

// Remote SCM reads; JSON on stdout, never a secret. Exit 1 when a section failed.
const ROUTES = { 'scm status': ['scmStatus', 'scmStatus'], 'change-request status': ['scmRead', 'changeRequestStatus'], 'ci status': ['scmRead', 'ciStatus'], 'review comments': ['scmRead', 'reviewComments'] };

const failed = (report) => ['changeRequests', 'ci', 'review'].some((key) => report[key]?.error) || (report.providers ?? []).some((item) => item.error);

export async function runScm(root, cmd, sub, args) {
  const route = ROUTES[`${cmd} ${sub}`];
  if (!route) return undefined;
  const report = await call(...route, root, { provider: args.provider, branch: args.branch, id: args.id, logs: Boolean(args.logs) });
  console.log(JSON.stringify(report, null, 2));
  if (failed(report)) process.exitCode = 1;
  return report;
}
