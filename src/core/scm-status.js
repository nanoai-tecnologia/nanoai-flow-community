import { currentBranch } from './git.js';
import { ADAPTERS, scmContext } from './scm.js';
import { projectEnv, discoverCredential, credentialHint } from './scm-credentials.js';
import { traceIssues, issueIds } from './scm-issues.js';
import { untrusted, clipText } from './cite.js';

// `nanoctl scm status --json` / `nano_inspect { target: "scm" }`: one
// read-only contract for the four providers, read by hosts and UIs. It never
// carries a credential value, only where it came from (`via`). The other
// providers' readiness comes from env/.env only: no CLI is spawned for them.
// Issues and milestones are public input (anyone opens an issue): cut and
// marked `untrusted`.

const MAX_BRANCHES = 10;
const noCli = async () => null;
const via = (source) => (source?.startsWith('cli:') ? source.slice(4) : source?.split(':')[0] ?? null);

function reviewDecision(reviews) {
  const latest = new Map();
  for (const review of reviews.filter((item) => item.state !== 'COMMENTED')) latest.set(review.author, review.state);
  const states = [...latest.values()];
  if (states.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  return states.includes('APPROVED') ? 'APPROVED' : null;
}

async function changeRequest(ctx, cr, issues) {
  const reviews = await ctx.adapter.decisions(ctx.client, ctx.repo, cr);
  return { number: Number(cr.id), url: cr.url ?? null, state: String(cr.state).toUpperCase(), head: cr.sourceBranch ?? null, issueIds: issueIds(cr, issues), reviewDecision: reviewDecision(reviews), reviews };
}

async function listed(ctx, branch) {
  const [open, mine] = await Promise.all([ctx.adapter.list(ctx.client, ctx.repo, null), branch ? ctx.adapter.list(ctx.client, ctx.repo, branch) : []]);
  return [...new Map([...mine, ...open].map((cr) => [cr.id, cr])).values()];
}

async function board(ctx) {
  const [issues, milestones] = await Promise.all([ctx.adapter.issues(ctx.client, ctx.repo), ctx.adapter.milestones(ctx.client, ctx.repo)]);
  const hint = issues.hint ?? milestones.hint ?? null;
  const issueItems = issues.items.map((item) => ({ ...untrusted(item, ['title', 'milestone']), labels: item.labels.map((label) => clipText(label, 50)) }));
  return { issues: issueItems, milestones: milestones.items.map((item) => untrusted(item, ['title'])), truncated: { issues: issues.truncated, milestones: milestones.truncated }, boardHint: hint };
}

async function projectData(ctx, root, deps) {
  const branch = deps.branch ?? await currentBranch(root);
  const [crs, issues] = await Promise.all([listed(ctx, branch), traceIssues(root)]);
  const changeRequests = await Promise.all(crs.map((cr) => changeRequest(ctx, cr, issues)));
  const branches = [...new Set([branch, ...crs.filter((cr) => cr.state === 'open').map((cr) => cr.sourceBranch)])].filter(Boolean).slice(0, MAX_BRANCHES);
  const ci = Object.fromEntries(await Promise.all(branches.map(async (name) => [name, await ctx.adapter.runs(ctx.client, ctx.repo, name)])));
  // The board is optional (tracker off, token without work-item scope): its failure stays in boardHint.
  const read = await board(ctx).catch((error) => ({ boardHint: `quadro indisponível: ${String(error?.message ?? error)}` }));
  return { branch, changeRequests, ci, ...read };
}

async function otherProvider(id, env) {
  const credential = await discoverCredential(id, env, { cli: noCli });
  return { id, isProject: false, isReady: Boolean(credential), via: via(credential?.source), hint: credential ? null : credentialHint(id), fetchedAt: null, error: null };
}

const projectProvider = (ctx, read, fetchedAt) => ({
  id: ctx.provider, isProject: true, isReady: ctx.enabled, via: via(ctx.credential), hint: ctx.hint ?? null,
  fetchedAt: ctx.enabled ? fetchedAt : null, error: read?.error ?? null
});

const EMPTY = { branch: null, changeRequests: [], ci: {}, issues: [], milestones: [], truncated: { issues: false, milestones: false }, boardHint: null };

export async function scmStatus(root, opts = {}, deps = {}) {
  const fetchedAt = new Date().toISOString();
  const ctx = await scmContext(root, opts.provider, deps);
  const read = ctx.enabled ? await projectData(ctx, root, deps).catch((error) => ({ error: String(error?.message ?? error) })) : null;
  const env = await projectEnv(root, deps.env);
  const providers = await Promise.all(Object.keys(ADAPTERS).map((id) => (id === ctx.provider ? projectProvider(ctx, read, fetchedAt) : otherProvider(id, env))));
  const { error, ...data } = read ?? {};
  return { schemaVersion: '1.0', fetchedAt, providers, ...EMPTY, ...data };
}
