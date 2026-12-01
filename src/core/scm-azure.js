import { changeState } from './provider-input-adapters.js';

// Azure DevOps Services REST 7.1 (PAT in Basic, or a Bearer from `az` /
// SYSTEM_ACCESSTOKEN); Azure DevOps Server at the user's NANO_AZURE_DEVOPS_URL.
// CI = the latest build of the branch or of its PR merge ref at the head
// commit. Issues = open work items (WIQL, first 100); milestones = the
// default team's current and future iterations.

const API = 'api-version=7.1';
const TOP = 100;
// partiallySucceeded = some task failed with continueOnError: not a pass for the CI round.
const RESULT = { succeeded: 'passed', skipped: 'passed', partiallySucceeded: 'failed', failed: 'failed', canceled: 'failed' };
const OPEN_THREADS = new Set(['active', 'pending']);
const BUILD = { succeeded: 'success', partiallySucceeded: 'failure', failed: 'failure', canceled: 'cancelled' };
const VOTES = { 10: 'APPROVED', 5: 'APPROVED', '-5': 'CHANGES_REQUESTED', '-10': 'CHANGES_REQUESTED' };
const OPEN_ITEMS = "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Done', 'Removed', 'Resolved', 'Completed') ORDER BY [System.ChangedDate] DESC";
const enc = encodeURIComponent;
const git = (repo) => `/${enc(repo.project)}/_apis/git/repositories/${enc(repo.name)}`;
const branchOf = (ref) => String(ref ?? '').replace(/^refs\/heads\//, '');
const safe = (part) => Boolean(part) && part !== '.' && part !== '..' && !/[\\/]/.test(part);
const valid = (repo) => (repo && [repo.org, repo.project, repo.name].every(safe) ? repo : null);

/** `{ org, project, name }` from dev.azure.com, ssh.dev.azure.com or *.visualstudio.com remotes. */
export function azureRepo(remote) {
  let parts;
  try { parts = String(remote?.path ?? '').split('/').map(decodeURIComponent); } catch { return null; }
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
const workItem = ({ id, fields = {}, _links, url }) => ({
  provider: 'azure', number: id, title: fields['System.Title'], url: _links?.html?.href ?? url, state: 'OPEN',
  labels: String(fields['System.Tags'] ?? '').split(';').map((tag) => tag.trim()).filter(Boolean),
  milestone: fields['System.IterationPath'] ?? null, assignees: fields['System.AssignedTo']?.displayName ? [fields['System.AssignedTo'].displayName] : []
});
const iteration = (raw) => ({ provider: 'azure', id: raw.id, title: raw.name, state: 'OPEN', dueOn: raw.attributes?.finishDate ?? null, openIssues: null, closedIssues: null });

async function builds(client, repo, ref) {
  const all = (await client.get(`/${enc(repo.project)}/_apis/build/builds?branchName=${enc(ref)}&$top=20&queryOrder=queueTimeDescending&${API}`)).value;
  return all.filter((item) => !item.repository?.name || item.repository.name === repo.name);
}

// A PR build runs on refs/pull/N/merge; its head commit is in triggerInfo.
async function headBuild(client, repo, { sha, branch }) {
  const open = (await azure.list(client, repo, branch)).find((cr) => cr.state === 'open');
  const refs = [`refs/heads/${branch}`, ...(open ? [`refs/pull/${open.id}/merge`] : [])];
  const all = (await Promise.all(refs.map((ref) => builds(client, repo, ref)))).flat();
  return all.find((item) => item.sourceVersion === sha || item.triggerInfo?.['pr.sourceSha'] === sha);
}

function envRepo(get) {
  const [org, project, name] = ['NANO_AZURE_DEVOPS_ORG', 'NANO_AZURE_DEVOPS_PROJECT', 'NANO_AZURE_DEVOPS_REPO'].map(get);
  return org && project && name ? { org, project, name } : null;
}

async function openWorkItems(client, repo) {
  const ids = (await client.post(`/${enc(repo.project)}/_apis/wit/wiql?$top=${TOP}&${API}`, { query: OPEN_ITEMS })).workItems.map((item) => item.id);
  if (!ids.length) return { items: [], truncated: false };
  const { value } = await client.get(`/${enc(repo.project)}/_apis/wit/workitems?ids=${ids.join(',')}&$expand=links&${API}`);
  return { items: value.map(workItem), truncated: ids.length === TOP };
}

export const azure = {
  repo: (get, remote) => valid(envRepo(get) ?? azureRepo(remote)),
  async list(client, repo, branch) {
    const query = branch ? `searchCriteria.status=all&searchCriteria.sourceRefName=${enc(`refs/heads/${branch}`)}` : 'searchCriteria.status=active';
    return (await client.get(`${git(repo)}/pullrequests?${query}&${API}`)).value.map(pull);
  },
  create: async (client, repo, input) => pull(await client.post(`${git(repo)}/pullrequests?${API}`, { title: input.title, sourceRefName: `refs/heads/${input.from}`, targetRefName: `refs/heads/${input.to}`, description: input.body ?? '' })),
  async ci(client, repo, ref) {
    const build = await headBuild(client, repo, ref);
    if (!build) return { jobs: [] };
    const { records } = await client.get(`/${enc(repo.project)}/_apis/build/builds/${build.id}/timeline?${API}`);
    return { jobs: records.filter((record) => record.type === 'Job').map(job(build)) };
  },
  log: (client, repo, item) => (item.logUrl ? client.text(item.logUrl) : null),
  runs: async (client, repo, branch) => (await builds(client, repo, `refs/heads/${branch}`)).map(run),
  decisions: async (client, repo, cr) => (await client.get(`${git(repo)}/pullRequests/${cr.id}/reviewers?${API}`)).value.filter((item) => VOTES[item.vote] && !item.isContainer).map(vote),
  reviews: async (client, repo, id) => (await client.get(`${git(repo)}/pullRequests/${id}/threads?${API}`)).value.flatMap(comments),
  issues: openWorkItems,
  async milestones(client, repo) {
    const { value } = await client.get(`/${enc(repo.project)}/_apis/work/teamsettings/iterations?${API}`);
    return { items: value.filter((item) => item.attributes?.timeFrame !== 'past').map(iteration), truncated: false };
  }
};
