import { changeState } from './provider-input-adapters.js';

// Bitbucket Cloud REST 2.0 (Bearer token or app password in Basic). CI comes
// from the commit build statuses, which carry no log. Issues and milestones
// exist only with the repository's issue tracker on (404 otherwise). Data
// Center (REST 1.0) is not covered.

const STATE = { SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'failed' };
const RESULT = { SUCCESSFUL: 'success', FAILED: 'failure', ERROR: 'failure', STOPPED: 'cancelled', EXPIRED: 'timed_out' };
const ALL_STATES = 'state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED';
const REPO = /^[\w.-]+\/[\w.-]+$/;
const PAGE = 50;
const NO_TRACKER = 'issue tracker do Bitbucket desligado neste repositório';

const validRepo = (value) => (REPO.test(value ?? '') && !value.includes('..') ? value : null);
const pull = (raw) => ({ id: String(raw.id), title: raw.title, url: raw.links?.html?.href, state: changeState(raw), sourceBranch: raw.source?.branch?.name, targetBranch: raw.destination?.branch?.name, headSha: raw.source?.commit?.hash });
const status = (raw) => ({ id: raw.key, name: raw.name ?? raw.key, url: raw.url, state: STATE[raw.state] ?? 'pending' });
function run(raw) {
  const done = raw.state?.name === 'COMPLETED';
  return { status: done ? 'completed' : 'in_progress', conclusion: done ? RESULT[raw.state.result?.name] ?? 'failure' : null, createdAt: raw.created_on, workflow: raw.target?.selector?.pattern ?? 'pipelines' };
}

const participation = (raw) => (raw.state === 'changes_requested' ? 'CHANGES_REQUESTED' : raw.approved ? 'APPROVED' : raw.participated_on ? 'COMMENTED' : null);
const decision = (raw) => ({ author: raw.user?.display_name, state: participation(raw), submittedAt: raw.participated_on ?? null, isBot: raw.user?.type === 'app_user' });
const comment = (raw) => ({ id: String(raw.id), thread: String(raw.parent?.id ?? raw.id), author: raw.user?.display_name, body: raw.content?.raw, path: raw.inline?.path ?? null, line: raw.inline?.to ?? null, resolved: raw.resolution ? true : null });
const issue = (raw) => ({ provider: 'bitbucket', number: raw.id, title: raw.title, url: raw.links?.html?.href, state: 'OPEN', labels: [raw.kind, raw.priority].filter(Boolean), milestone: raw.milestone?.name ?? null, assignees: raw.assignee ? [raw.assignee.display_name] : [] });
const milestone = (raw) => ({ provider: 'bitbucket', id: raw.id, title: raw.name, state: 'OPEN', dueOn: null, openIssues: null, closedIssues: null });

async function tracker(client, path, map) {
  try {
    const page = await client.get(path);
    return { items: page.values.map(map), truncated: Boolean(page.next) };
  } catch (error) {
    if (/HTTP 404/.test(error.message)) return { items: [], truncated: false, hint: NO_TRACKER };
    throw error;
  }
}

export const bitbucket = {
  repo: (get, remote) => validRepo(get('NANO_BITBUCKET_WORKSPACE') && get('NANO_BITBUCKET_REPO') ? `${get('NANO_BITBUCKET_WORKSPACE')}/${get('NANO_BITBUCKET_REPO')}` : remote?.path),
  async list(client, repo, branch) {
    const query = branch ? `q=${encodeURIComponent(`source.branch.name="${branch}"`)}&${ALL_STATES}` : 'state=OPEN';
    return (await client.get(`/repositories/${repo}/pullrequests?${query}&pagelen=50`)).values.map(pull);
  },
  create: async (client, repo, input) => pull(await client.post(`/repositories/${repo}/pullrequests`, { title: input.title, source: { branch: { name: input.from } }, destination: { branch: { name: input.to } }, description: input.body ?? '' })),
  ci: async (client, repo, { sha }) => {
    const page = await client.get(`/repositories/${repo}/commit/${sha}/statuses?pagelen=100`);
    return { jobs: page.values.map(status), truncated: Boolean(page.next) };
  },
  runs: async (client, repo, branch) => (await client.get(`/repositories/${repo}/pipelines/?target.branch=${encodeURIComponent(branch)}&sort=-created_on&pagelen=20`)).values.map(run),
  decisions: async (client, repo, cr) => ((await client.get(`/repositories/${repo}/pullrequests/${cr.id}`)).participants ?? []).map(decision).filter((item) => item.state),
  reviews: async (client, repo, id) => (await client.get(`/repositories/${repo}/pullrequests/${id}/comments?pagelen=100`)).values.filter((item) => !item.deleted).map(comment),
  issues: (client, repo) => tracker(client, `/repositories/${repo}/issues?q=${encodeURIComponent('state="new" OR state="open"')}&pagelen=${PAGE}`, issue),
  milestones: (client, repo) => tracker(client, `/repositories/${repo}/milestones?pagelen=${PAGE}`, milestone)
};
