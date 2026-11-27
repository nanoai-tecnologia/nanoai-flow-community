import { currentBranch, headSha } from './git.js';
import { scmContext, publicView } from './scm.js';
import { redact } from './redact.js';
import { untrusted } from './cite.js';

// Granular reads of the remote SCM: CLI `change-request status`, `ci status`
// (head-commit jobs, with log tails on --logs; the CI-round repair reads it)
// and `review comments` (threads). The aggregate for UIs is scm-status.js.
// A failing read reports `{ error }` instead of throwing. Job logs are
// redacted and marked untrusted: they are data from the CI, not instructions.

const LOG_LINES = 200;
const tail = (text) => String(text).split(/\r?\n/).slice(-LOG_LINES).join('\n');

async function section(read) {
  try { return await read(); } catch (error) { return { error: String(error?.message ?? error) }; }
}

// No job, or a truncated list without a failure, is `unknown`: never green.
function ciState(jobs, truncated) {
  if (jobs.some((job) => job.state === 'failed')) return 'failed';
  if (!jobs.length || truncated) return 'unknown';
  return jobs.some((job) => job.state === 'pending') ? 'pending' : 'passed';
}

async function withLog(ctx, job) {
  const log = await Promise.resolve(ctx.adapter.log?.(ctx.client, ctx.repo, job)).catch(() => null);
  return log ? { ...job, log: tail(redact(log, ctx.secrets)), untrusted: true } : job;
}

async function readCi(ctx, ref, logs) {
  const { jobs, truncated = false } = ref.sha ? await ctx.adapter.ci(ctx.client, ctx.repo, ref) : { jobs: [] };
  const failed = jobs.filter((job) => job.state === 'failed');
  return { state: ciState(jobs, truncated), sha: ref.sha, truncated, jobs, failed: logs ? await Promise.all(failed.map((job) => withLog(ctx, job))) : failed };
}

function threadsOf(comments) {
  const threads = new Map();
  for (const { thread: id, ...comment } of comments) {
    const thread = threads.get(id) ?? { id, path: comment.path, line: comment.line, resolved: comment.resolved, comments: [] };
    thread.comments.push(untrusted(comment, ['body'], 500));
    threads.set(id, thread);
  }
  return [...threads.values()];
}

async function readReviews(ctx, id) {
  const threads = id ? threadsOf(await ctx.adapter.reviews(ctx.client, ctx.repo, id)) : [];
  return { changeRequest: id ?? null, threads, openThreads: threads.filter((thread) => thread.resolved !== true).length };
}

const current = (list) => (list.find((item) => item.state === 'open') ?? list[0])?.id;

async function report(root, opts, deps, build) {
  const ctx = await scmContext(root, opts.provider, deps);
  if (!ctx.enabled) return publicView(ctx);
  const ref = { branch: opts.branch ?? deps.branch ?? await currentBranch(root), sha: opts.sha ?? deps.sha ?? await headSha(root) };
  return { ...publicView(ctx), ...ref, ...(await build(ctx, ref)) };
}

export const changeRequestStatus = (root, opts = {}, deps = {}) => report(root, opts, deps, async (ctx, ref) => ({
  changeRequests: await section(async () => (await ctx.adapter.list(ctx.client, ctx.repo, ref.branch)).map((cr) => untrusted(cr, ['title'])))
}));

export const ciStatus = (root, opts = {}, deps = {}) => report(root, opts, deps, async (ctx, ref) => ({
  ci: await section(() => readCi(ctx, ref, Boolean(opts.logs)))
}));

export const reviewComments = (root, opts = {}, deps = {}) => report(root, opts, deps, async (ctx, ref) => ({
  review: await section(async () => readReviews(ctx, opts.id ?? current(await ctx.adapter.list(ctx.client, ctx.repo, ref.branch))))
}));
