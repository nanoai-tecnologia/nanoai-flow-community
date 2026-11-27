import { changeState } from './provider-input-adapters.js';

// GitLab REST v4: gitlab.com or self-managed (NANO_GITLAB_URL, scm.base_url,
// or the remote host). The project is its numeric id or its full path.

const STATUS = { success: 'passed', skipped: 'passed', manual: 'passed', failed: 'failed', canceled: 'failed' };
const PIPELINE = { success: 'success', skipped: 'success', failed: 'failure', canceled: 'cancelled' };
const project = (repo) => `/projects/${encodeURIComponent(repo)}`;

const mergeRequest = (raw) => ({ id: String(raw.iid), title: raw.title, url: raw.web_url, state: changeState(raw), sourceBranch: raw.source_branch, targetBranch: raw.target_branch, headSha: raw.sha });
const job = (raw) => ({ id: String(raw.id), name: raw.name, url: raw.web_url, state: raw.allow_failure && raw.status === 'failed' ? 'passed' : STATUS[raw.status] ?? 'pending' });
const run = (raw) => ({ status: PIPELINE[raw.status] ? 'completed' : 'in_progress', conclusion: PIPELINE[raw.status] ?? null, createdAt: raw.created_at, workflow: raw.source ?? 'pipeline' });
const approval = (raw) => ({ author: raw.user?.username, state: 'APPROVED', submittedAt: null, isBot: Boolean(raw.user?.bot) });
const notes = (discussion) => discussion.notes.filter((note) => !note.system).map((note) => ({
  id: String(note.id), thread: String(discussion.id), author: note.author?.username, body: note.body,
  path: note.position?.new_path ?? null, line: note.position?.new_line ?? null, resolved: note.resolvable ? Boolean(note.resolved) : null
}));

export const gitlab = {
  repo: (get, remote) => get('NANO_GITLAB_PROJECT_ID') ?? remote?.path,
  baseUrl: (get, remote) => `${(get('NANO_GITLAB_URL') ?? (remote ? `https://${remote.host}` : 'https://gitlab.com')).replace(/\/$/, '')}/api/v4`,
  async list(client, repo, branch) {
    const query = branch ? `state=all&source_branch=${encodeURIComponent(branch)}` : 'state=opened';
    return (await client.get(`${project(repo)}/merge_requests?${query}&per_page=50`)).map(mergeRequest);
  },
  create: async (client, repo, input) => mergeRequest(await client.post(`${project(repo)}/merge_requests`, { title: input.title, source_branch: input.from, target_branch: input.to, description: input.body ?? '' })),
  async ci(client, repo, { sha }) {
    const [pipeline] = await client.get(`${project(repo)}/pipelines?sha=${sha}&per_page=1`);
    return pipeline ? (await client.get(`${project(repo)}/pipelines/${pipeline.id}/jobs?per_page=100`)).map(job) : [];
  },
  log: (client, repo, item) => client.text(`${project(repo)}/jobs/${item.id}/trace`),
  runs: async (client, repo, branch) => (await client.get(`${project(repo)}/pipelines?ref=${encodeURIComponent(branch)}&per_page=20`)).map(run),
  decisions: async (client, repo, cr) => ((await client.get(`${project(repo)}/merge_requests/${cr.id}/approvals`)).approved_by ?? []).map(approval),
  reviews: async (client, repo, id) => (await client.get(`${project(repo)}/merge_requests/${id}/discussions?per_page=100`)).flatMap(notes)
};
