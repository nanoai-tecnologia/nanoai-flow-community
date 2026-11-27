import { changeState } from './provider-input-adapters.js';

// GitHub REST v3 (github.com, or GHES at the user's NANO_GITHUB_API_URL).
// Check runs and reviews are paginated; review thread resolution is
// GraphQL-only, so `resolved` stays null. Issues and milestones: first page.

const PER_PAGE = 100;
const MAX_PAGES = 5;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const PASSED = new Set(['success', 'neutral', 'skipped']);
const CONCLUSION = { success: 'success', neutral: 'success', skipped: 'success', timed_out: 'timed_out', cancelled: 'cancelled' };

const validRepo = (value) => (REPO.test(value ?? '') && !value.includes('..') ? value : null);
const pull = (raw) => ({ id: String(raw.number), title: raw.title, url: raw.html_url, state: changeState(raw), sourceBranch: raw.head?.ref, targetBranch: raw.base?.ref, headSha: raw.head?.sha });
const job = (run) => ({ id: String(run.id), name: run.name, url: run.html_url, state: run.status !== 'completed' ? 'pending' : PASSED.has(run.conclusion) ? 'passed' : 'failed' });
const comment = (raw) => ({ id: String(raw.id), thread: String(raw.in_reply_to_id ?? raw.id), author: raw.user?.login, body: raw.body, path: raw.path ?? null, line: raw.line ?? raw.original_line ?? null, resolved: null });
const run = (raw) => ({ status: raw.status === 'completed' ? 'completed' : 'in_progress', conclusion: raw.status === 'completed' ? CONCLUSION[raw.conclusion] ?? 'failure' : null, createdAt: raw.created_at, workflow: raw.name });
const decision = (raw) => ({ author: raw.user?.login, state: raw.state, submittedAt: raw.submitted_at ?? null, isBot: raw.user?.type === 'Bot' });
const review = (raw) => ({ id: `review-${raw.id}`, thread: `review-${raw.id}`, author: raw.user?.login, body: raw.body, state: String(raw.state).toLowerCase(), path: null, line: null, resolved: null });
const issue = (raw) => ({ provider: 'github', number: raw.number, title: raw.title, url: raw.html_url, state: 'OPEN', labels: (raw.labels ?? []).map((label) => label.name ?? label), milestone: raw.milestone?.title ?? null, assignees: (raw.assignees ?? []).map((user) => user.login) });
const milestone = (raw) => ({ provider: 'github', number: raw.number, title: raw.title, state: 'OPEN', dueOn: raw.due_on ?? null, openIssues: raw.open_issues ?? null, closedIssues: raw.closed_issues ?? null });
const join = (path) => (path.includes('?') ? '&' : '?');

async function paged(client, path, pick = (data) => data) {
  const items = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = pick(await client.get(`${path}${join(path)}per_page=${PER_PAGE}&page=${page}`));
    items.push(...batch);
    if (batch.length < PER_PAGE) return { items, truncated: false };
  }
  return { items, truncated: true };
}

async function firstPage(client, path, map) {
  const raw = await client.get(`${path}${join(path)}per_page=${PER_PAGE}`);
  return { items: raw.filter((item) => !item.pull_request).map(map), truncated: raw.length === PER_PAGE };
}

export const github = {
  repo: (get, remote) => validRepo(get('NANO_GITHUB_REPO') ?? remote?.path),
  async list(client, repo, branch) {
    const query = branch ? `state=all&head=${encodeURIComponent(`${repo.split('/')[0]}:${branch}`)}` : 'state=open';
    return (await client.get(`/repos/${repo}/pulls?${query}&per_page=50`)).map(pull);
  },
  create: async (client, repo, input) => pull(await client.post(`/repos/${repo}/pulls`, { title: input.title, head: input.from, base: input.to, body: input.body ?? '' })),
  async ci(client, repo, { sha }) {
    const { items, truncated } = await paged(client, `/repos/${repo}/commits/${sha}/check-runs`, (data) => data.check_runs);
    return { jobs: items.map(job), truncated };
  },
  log: (client, repo, item) => client.text(`/repos/${repo}/actions/jobs/${item.id}/logs`),
  runs: async (client, repo, branch) => (await client.get(`/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=20`)).workflow_runs.map(run),
  decisions: async (client, repo, cr) => (await paged(client, `/repos/${repo}/pulls/${cr.id}/reviews`)).items.filter((item) => !['PENDING', 'DISMISSED'].includes(item.state)).map(decision),
  async reviews(client, repo, id) {
    const [reviews, comments] = await Promise.all([paged(client, `/repos/${repo}/pulls/${id}/reviews`), paged(client, `/repos/${repo}/pulls/${id}/comments`)]);
    return [...reviews.items.filter((item) => item.body).map(review), ...comments.items.map(comment)];
  },
  issues: (client, repo) => firstPage(client, `/repos/${repo}/issues?state=open`, issue),
  milestones: (client, repo) => firstPage(client, `/repos/${repo}/milestones?state=open`, milestone)
};
