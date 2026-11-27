import { changeState } from './provider-input-adapters.js';

// Azure DevOps Services REST 7.1 (PAT in Basic, or a Bearer from `az` /
// SYSTEM_ACCESSTOKEN). Azure DevOps Server: NANO_AZURE_DEVOPS_URL with the
// collection URL. CI = the latest build of the branch at the head commit.

const API = 'api-version=7.1';
const RESULT = { succeeded: 'passed', partiallySucceeded: 'passed', skipped: 'passed', failed: 'failed', canceled: 'failed' };
const OPEN_THREADS = new Set(['active', 'pending']);
const BUILD = { succeeded: 'success', partiallySucceeded: 'success', failed: 'failure', canceled: 'cancelled' };
const VOTES = { 10: 'APPROVED', 5: 'APPROVED', '-5': 'CHANGES_REQUESTED', '-10': 'CHANGES_REQUESTED' };
const enc = encodeURIComponent;
const git = (repo) => `/${enc(repo.project)}/_apis/git/repositories/${enc(repo.name)}`;
const branchOf = (ref) => String(ref ?? '').replace(/^refs\/heads\//, '');

/** `{ org, project, name }` from dev.azure.com, ssh.dev.azure.com or *.visualstudio.com remotes. */
export function azureRepo(remote) {
  const parts = String(remote?.path ?? '').split('/').map(decodeURIComponent);
  if (remote?.host.startsWith('ssh.')) return parts[0] === 'v3' && parts[3] ? { org: parts[1], project: parts[2], name: parts[3] } : null;
  const at = parts.indexOf('_git');
  if (at < 1 || !parts[at + 1]) return null;
  return { org: remote.host.endsWith('.visualstudio.com') ? remote.host.split('.')[0] : parts[0], project: parts[at - 1], name: parts[at + 1] };
}

const webUrl = (raw) => (raw.repository?.webUrl ? `${raw.repository.webUrl}/pullrequest/${raw.pullRequestId}` : raw.url);
const pull = (raw) => ({ id: String(raw.pullRequestId), title: raw.title, url: webUrl(raw), state: changeState(raw), sourceBranch: branchOf(raw.sourceRefName), targetBranch: branchOf(raw.targetRefName), headSha: raw.lastMergeSourceCommit?.commitId });
const job = (build) => (record) => ({ id: record.id, name: record.name, url: build._links?.web?.href, logUrl: record.log?.url, state: record.state !== 'completed' ? 'pending' : RESULT[record.result] ?? 'failed' });
const run = (raw) => ({ status: raw.status === 'completed' ? 'completed' : 'in_progress', conclusion: raw.status === 'completed' ? BUILD[raw.result] ?? 'failure' : null, createdAt: raw.queueTime, workflow: raw.definition?.name });
const vote = (raw) => ({ author: raw.displayName ?? raw.uniqueName, state: VOTES[raw.vote], submittedAt: null, isBot: false });
const comments = (thread) => (thread.comments ?? []).filter((item) => item.commentType !== 'system').map((item) => ({
  id: `${thread.id}-${item.id}`, thread: String(thread.id), author: item.author?.displayName, body: item.content,
  path: thread.threadContext?.filePath ?? null, line: thread.threadContext?.rightFileStart?.line ?? null, resolved: thread.status ? !OPEN_THREADS.has(thread.status) : null
}));

async function builds(client, repo, branch) {
  const all = (await client.get(`/${enc(repo.project)}/_apis/build/builds?branchName=${enc(`refs/heads/${branch}`)}&$top=20&queryOrder=queueTimeDescending&${API}`)).value;
  return all.filter((item) => !item.repository?.name || item.repository.name === repo.name);
}

function envRepo(get) {
  const [org, project, name] = ['NANO_AZURE_DEVOPS_ORG', 'NANO_AZURE_DEVOPS_PROJECT', 'NANO_AZURE_DEVOPS_REPO'].map(get);
  return org && project && name ? { org, project, name } : null;
}

export const azure = {
  repo: (get, remote) => envRepo(get) ?? azureRepo(remote),
  baseUrl: (get, remote, repo) => get('NANO_AZURE_DEVOPS_URL') ?? `https://dev.azure.com/${enc(repo.org)}`,
  async list(client, repo, branch) {
    const query = branch ? `searchCriteria.status=all&searchCriteria.sourceRefName=${enc(`refs/heads/${branch}`)}` : 'searchCriteria.status=active';
    return (await client.get(`${git(repo)}/pullrequests?${query}&${API}`)).value.map(pull);
  },
  create: async (client, repo, input) => pull(await client.post(`${git(repo)}/pullrequests?${API}`, { title: input.title, sourceRefName: `refs/heads/${input.from}`, targetRefName: `refs/heads/${input.to}`, description: input.body ?? '' })),
  async ci(client, repo, { sha, branch }) {
    const build = (await builds(client, repo, branch)).find((item) => item.sourceVersion === sha);
    if (!build) return [];
    const { records } = await client.get(`/${enc(repo.project)}/_apis/build/builds/${build.id}/timeline?${API}`);
    return records.filter((record) => record.type === 'Job').map(job(build));
  },
  log: (client, repo, item) => (item.logUrl ? client.text(item.logUrl) : null),
  runs: async (client, repo, branch) => (await builds(client, repo, branch)).map(run),
  decisions: async (client, repo, cr) => (await client.get(`${git(repo)}/pullRequests/${cr.id}/reviewers?${API}`)).value.filter((item) => VOTES[item.vote] && !item.isContainer).map(vote),
  reviews: async (client, repo, id) => (await client.get(`${git(repo)}/pullRequests/${id}/threads?${API}`)).value.flatMap(comments)
};
