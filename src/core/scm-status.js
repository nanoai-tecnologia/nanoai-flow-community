import { currentBranch } from './git.js';
import { loadTraceInput } from './trace-input.js';
import { ADAPTERS, scmContext } from './scm.js';
import { projectEnv, discoverCredential, credentialHint } from './scm-credentials.js';

// `nanoctl scm status --json` / `nano_inspect { target: "scm" }`: one
// contract for the four providers, read by hosts and UIs. It never carries a
// credential value, only where it came from (`via`).

const MAX_BRANCHES = 10;
const JIRA_LIKE = /(?:^|\/)([A-Z][A-Z0-9]+-\d+)/;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const via = (source) => (source?.startsWith('cli:') ? source.slice(4) : source?.split(':')[0] ?? null);

function reviewDecision(reviews) {
  const latest = new Map();
  for (const review of reviews.filter((item) => item.state !== 'COMMENTED')) latest.set(review.author, review.state);
  const states = [...latest.values()];
  if (states.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  return states.includes('APPROVED') ? 'APPROVED' : null;
}

// Linked by the trace-input (change request id or source branch) or by the
// issue id in the branch name; a JIRA-like key in the branch is the fallback.
function issueIds(cr, issues) {
  const head = String(cr.sourceBranch ?? '');
  const named = (id) => new RegExp(`(^|[/-])${escape(id)}($|[/-])`, 'i').test(head);
  const linked = issues.filter((issue) => named(issue.id) || issue.changeRequests.some((item) => item.id === cr.id || item.sourceBranch === head)).map((issue) => issue.id);
  const key = head.match(JIRA_LIKE)?.[1];
  return linked.length || !key ? linked : [key];
}

async function changeRequest(ctx, cr, issues) {
  const reviews = await ctx.adapter.decisions(ctx.client, ctx.repo, cr);
  return { number: Number(cr.id), url: cr.url ?? null, state: String(cr.state).toUpperCase(), head: cr.sourceBranch ?? null, issueIds: issueIds(cr, issues), reviewDecision: reviewDecision(reviews), reviews };
}

async function listed(ctx, branch) {
  const [open, mine] = await Promise.all([ctx.adapter.list(ctx.client, ctx.repo, null), branch ? ctx.adapter.list(ctx.client, ctx.repo, branch) : []]);
  return [...new Map([...mine, ...open].map((cr) => [cr.id, cr])).values()];
}

async function projectData(ctx, root, deps) {
  const branch = deps.branch ?? await currentBranch(root);
  const issues = (await loadTraceInput(root, { optional: true }).catch(() => null))?.issues ?? [];
  const crs = await listed(ctx, branch);
  const changeRequests = await Promise.all(crs.map((cr) => changeRequest(ctx, cr, issues)));
  const branches = [...new Set([branch, ...crs.filter((cr) => cr.state === 'open').map((cr) => cr.sourceBranch)])].filter(Boolean).slice(0, MAX_BRANCHES);
  const ci = Object.fromEntries(await Promise.all(branches.map(async (name) => [name, await ctx.adapter.runs(ctx.client, ctx.repo, name)])));
  return { branch, changeRequests, ci };
}

async function otherProvider(id, env, deps) {
  const credential = await discoverCredential(id, env, { cli: deps.cli });
  return { id, isProject: false, isReady: Boolean(credential), via: via(credential?.source), hint: credential ? null : credentialHint(id), fetchedAt: null, error: null };
}

const projectProvider = (ctx, read, fetchedAt) => ({
  id: ctx.provider, isProject: true, isReady: ctx.enabled, via: via(ctx.credential), hint: ctx.hint ?? null,
  fetchedAt: ctx.enabled ? fetchedAt : null, error: read?.error ?? null
});

export async function scmStatus(root, opts = {}, deps = {}) {
  const fetchedAt = new Date().toISOString();
  const ctx = await scmContext(root, opts.provider, deps);
  const read = ctx.enabled ? await projectData(ctx, root, deps).catch((error) => ({ error: String(error?.message ?? error) })) : null;
  const env = await projectEnv(root, deps.env);
  const providers = await Promise.all(Object.keys(ADAPTERS).map((id) => (id === ctx.provider ? projectProvider(ctx, read, fetchedAt) : otherProvider(id, env, deps))));
  return { schemaVersion: '1.0', fetchedAt, branch: read?.branch ?? null, providers, changeRequests: read?.changeRequests ?? [], ci: read?.ci ?? {} };
}
