import { changeState } from './provider-input-adapters.js';
import { paged, firstPage } from './scm-pages.js';

// GitLab REST v4: gitlab.com or self-managed at the user's NANO_GITLAB_URL.
// The project is its numeric id or its full path. Issues and milestones:
// first page; milestone issue counts are not in the list response.

const STATUS = { success: 'passed', skipped: 'passed', manual: 'passed', failed: 'failed', canceled: 'failed' };
const PIPELINE = { success: 'success', skipped: 'success', failed: 'failure', canceled: 'cancelled' };
const PROJECT = /^(\d+|[\w.-]+(\/[\w.-]+)+)$/;
const validProject = (value) => (PROJECT.test(String(value ?? '')) && !String(value).includes('..') ? String(value) : null);
const project = (repo) => `/projects/${encodeURIComponent(repo)}`;

const mergeRequest = (raw) => ({ id: String(raw.iid), title: raw.title, url: raw.web_url, state: changeState(raw), sourceBranch: raw.source_branch, targetBranch: raw.target_branch, headSha: raw.sha });
const job = (raw) => ({ id: String(raw.id), name: raw.name, url: raw.web_url, state: raw.allow_failure && raw.status === 'failed' ? 'passed' : STATUS[raw.status] ?? 'pending' });
const run = (raw) => ({ status: PIPELINE[raw.status] ? 'completed' : 'in_progress', conclusion: PIPELINE[raw.status] ?? null, createdAt: raw.created_at, workflow: raw.source ?? 'pipeline' });
const approval = (raw) => ({ author: raw.user?.username, state: 'APPROVED', submittedAt: null, isBot: Boolean(raw.user?.bot) });
const notes = (discussion) => discussion.notes.filter((note) => !note.system).map((note) => ({
  id: String(note.id), thread: String(discussion.id), author: note.author?.username, body: note.body,
  path: note.position?.new_path ?? null, line: note.position?.new_line ?? null, resolved: note.resolvable ? Boolean(note.resolved) : null
}));
const issue = (raw) => ({ provider: 'gitlab', number: raw.iid, title: raw.title, url: raw.web_url, state: 'OPEN', labels: raw.labels ?? [], milestone: raw.milestone?.title ?? null, assignees: (raw.assignees ?? []).map((user) => user.username) });
const milestone = (raw) => ({ provider: 'gitlab', number: raw.iid, title: raw.title, state: 'OPEN', dueOn: raw.due_date ?? null, openIssues: null, closedIssues: null });

// Every pipeline of the sha (branch, MR, retried); per job name, the newest wins.
async function shaJobs(client, repo, sha) {
  const pipelines = await paged(client, `${project(repo)}/pipelines?sha=${sha}`);
  const lists = await Promise.all(pipelines.items.map((pipeline) => paged(client, `${project(repo)}/pipelines/${pipeline.id}/jobs`)));
  const newestLast = lists.flatMap((list) => list.items).reverse();
  return { jobs: [...new Map(newestLast.map((item) => [item.name, item])).values()].map(job), truncated: pipelines.truncated || lists.some((list) => list.truncated) };
}

export const gitlab = {
  repo: (get, remote) => validProject(get('NANO_GITLAB_PROJECT_ID') ?? remote?.path),
  async list(client, repo, branch) {
    const query = branch ? `state=all&source_branch=${encodeURIComponent(branch)}` : 'state=opened';
    return (await client.get(`${project(repo)}/merge_requests?${query}&per_page=50`)).map(mergeRequest);
  },
  create: async (client, repo, input) => mergeRequest(await client.post(`${project(repo)}/merge_requests`, { title: input.title, source_branch: input.from, target_branch: input.to, description: input.body ?? '' })),
  ci: (client, repo, { sha }) => shaJobs(client, repo, sha),
  log: (client, repo, item) => client.text(`${project(repo)}/jobs/${item.id}/trace`),
  runs: async (client, repo, branch) => (await client.get(`${project(repo)}/pipelines?ref=${encodeURIComponent(branch)}&per_page=20`)).map(run),
  decisions: async (client, repo, cr) => ((await client.get(`${project(repo)}/merge_requests/${cr.id}/approvals`)).approved_by ?? []).map(approval),
  reviews: async (client, repo, id) => (await client.get(`${project(repo)}/merge_requests/${id}/discussions?per_page=100`)).flatMap(notes),
  issues: (client, repo) => firstPage(client, `${project(repo)}/issues?state=opened`, issue),
  milestones: (client, repo) => firstPage(client, `${project(repo)}/milestones?state=active`, milestone)
};
