import { loadTraceInput } from './trace-input.js';

// Which issues a change request belongs to: the trace-input links it (change
// request id or source branch) or the issue id appears in the branch name; a
// JIRA-like key in the branch is the fallback.

const JIRA_LIKE = /(?:^|\/)([A-Z][A-Z0-9]+-\d+)/;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function traceIssues(root) {
  return (await loadTraceInput(root, { optional: true }).catch(() => null))?.issues ?? [];
}

/** Issue ids of `{ id, sourceBranch }` given the trace-input issues. */
export function issueIds(cr, issues) {
  const head = String(cr.sourceBranch ?? '');
  const named = (id) => new RegExp(`(^|[/-])${escape(id)}($|[/-])`, 'i').test(head);
  const linked = issues.filter((issue) => named(issue.id) || issue.changeRequests.some((item) => item.id === cr.id || item.sourceBranch === head)).map((issue) => issue.id);
  const key = head.match(JIRA_LIKE)?.[1];
  return linked.length || !key ? linked : [key];
}
