import { changeState } from './provider-input-adapters.js';

// GitHub REST v3: github.com, or GitHub Enterprise Server through
// NANO_GITHUB_API_URL / scm.base_url (or the remote host + /api/v3).
// Review thread resolution is GraphQL-only, so `resolved` stays null.

const PASSED = new Set(['success', 'neutral', 'skipped']);
const CONCLUSION = { success: 'success', neutral: 'success', skipped: 'success', timed_out: 'timed_out', cancelled: 'cancelled' };

const pull = (raw) => ({ id: String(raw.number), title: raw.title, url: raw.html_url, state: changeState(raw), sourceBranch: raw.head?.ref, targetBranch: raw.base?.ref, headSha: raw.head?.sha });
const job = (run) => ({ id: String(run.id), name: run.name, url: run.html_url, state: run.status !== 'completed' ? 'pending' : PASSED.has(run.conclusion) ? 'passed' : 'failed' });
const comment = (raw) => ({ id: String(raw.id), thread: String(raw.in_reply_to_id ?? raw.id), author: raw.user?.login, body: raw.body, path: raw.path ?? null, line: raw.line ?? raw.original_line ?? null, resolved: null });
const run = (raw) => ({ status: raw.status === 'completed' ? 'completed' : 'in_progress', conclusion: raw.status === 'completed' ? CONCLUSION[raw.conclusion] ?? 'failure' : null, createdAt: raw.created_at, workflow: raw.name });
const decision = (raw) => ({ author: raw.user?.login, state: raw.state, submittedAt: raw.submitted_at ?? null, isBot: raw.user?.type === 'Bot' });
const review = (raw) => ({ id: `review-${raw.id}`, thread: `review-${raw.id}`, author: raw.user?.login, body: raw.body, state: String(raw.state).toLowerCase(), path: null, line: null, resolved: null });

export const github = {
  repo: (get, remote) => get('NANO_GITHUB_REPO') ?? remote?.path,
  baseUrl: (get, remote) => get('NANO_GITHUB_API_URL') ?? (remote && remote.host !== 'github.com' ? `https://${remote.host}/api/v3` : 'https://api.github.com'),
  async list(client, repo, branch) {
    const query = branch ? `state=all&head=${encodeURIComponent(`${repo.split('/')[0]}:${branch}`)}` : 'state=open';
    return (await client.get(`/repos/${repo}/pulls?${query}&per_page=50`)).map(pull);
  },
  create: async (client, repo, input) => pull(await client.post(`/repos/${repo}/pulls`, { title: input.title, head: input.from, base: input.to, body: input.body ?? '' })),
  ci: async (client, repo, { sha }) => (await client.get(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`)).check_runs.map(job),
  log: (client, repo, item) => client.text(`/repos/${repo}/actions/jobs/${item.id}/logs`),
  runs: async (client, repo, branch) => (await client.get(`/repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=20`)).workflow_runs.map(run),
  decisions: async (client, repo, cr) => (await client.get(`/repos/${repo}/pulls/${cr.id}/reviews?per_page=100`)).filter((item) => !['PENDING', 'DISMISSED'].includes(item.state)).map(decision),
  async reviews(client, repo, id) {
    const [reviews, comments] = await Promise.all([client.get(`/repos/${repo}/pulls/${id}/reviews?per_page=100`), client.get(`/repos/${repo}/pulls/${id}/comments?per_page=100`)]);
    return [...reviews.filter((item) => item.body).map(review), ...comments.map(comment)];
  }
};
