import { changeState } from './provider-input-adapters.js';

// Bitbucket Cloud REST 2.0 (Bearer token or app password in Basic). CI comes
// from the commit build statuses, which carry no log. Data Center (REST 1.0)
// is not covered.

const STATE = { SUCCESSFUL: 'passed', FAILED: 'failed', STOPPED: 'failed' };
const RESULT = { SUCCESSFUL: 'success', FAILED: 'failure', ERROR: 'failure', STOPPED: 'cancelled', EXPIRED: 'timed_out' };
const ALL_STATES = 'state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED';

const pull = (raw) => ({ id: String(raw.id), title: raw.title, url: raw.links?.html?.href, state: changeState(raw), sourceBranch: raw.source?.branch?.name, targetBranch: raw.destination?.branch?.name, headSha: raw.source?.commit?.hash });
const status = (raw) => ({ id: raw.key, name: raw.name ?? raw.key, url: raw.url, state: STATE[raw.state] ?? 'pending' });
function run(raw) {
  const done = raw.state?.name === 'COMPLETED';
  return { status: done ? 'completed' : 'in_progress', conclusion: done ? RESULT[raw.state.result?.name] ?? 'failure' : null, createdAt: raw.created_on, workflow: raw.target?.selector?.pattern ?? 'pipelines' };
}

const participation = (raw) => (raw.state === 'changes_requested' ? 'CHANGES_REQUESTED' : raw.approved ? 'APPROVED' : raw.participated_on ? 'COMMENTED' : null);
const decision = (raw) => ({ author: raw.user?.display_name, state: participation(raw), submittedAt: raw.participated_on ?? null, isBot: raw.user?.type === 'app_user' });
const comment = (raw) => ({ id: String(raw.id), thread: String(raw.parent?.id ?? raw.id), author: raw.user?.display_name, body: raw.content?.raw, path: raw.inline?.path ?? null, line: raw.inline?.to ?? null, resolved: raw.resolution ? true : null });

export const bitbucket = {
  repo: (get, remote) => (get('NANO_BITBUCKET_WORKSPACE') && get('NANO_BITBUCKET_REPO') ? `${get('NANO_BITBUCKET_WORKSPACE')}/${get('NANO_BITBUCKET_REPO')}` : remote?.path),
  baseUrl: (get) => get('NANO_BITBUCKET_URL') ?? 'https://api.bitbucket.org/2.0',
  async list(client, repo, branch) {
    const query = branch ? `q=${encodeURIComponent(`source.branch.name="${branch}"`)}&${ALL_STATES}` : 'state=OPEN';
    return (await client.get(`/repositories/${repo}/pullrequests?${query}&pagelen=50`)).values.map(pull);
  },
  create: async (client, repo, input) => pull(await client.post(`/repositories/${repo}/pullrequests`, { title: input.title, source: { branch: { name: input.from } }, destination: { branch: { name: input.to } }, description: input.body ?? '' })),
  ci: async (client, repo, { sha }) => (await client.get(`/repositories/${repo}/commit/${sha}/statuses?pagelen=100`)).values.map(status),
  runs: async (client, repo, branch) => (await client.get(`/repositories/${repo}/pipelines/?target.branch=${encodeURIComponent(branch)}&sort=-created_on&pagelen=20`)).values.map(run),
  decisions: async (client, repo, cr) => ((await client.get(`/repositories/${repo}/pullrequests/${cr.id}`)).participants ?? []).map(decision).filter((item) => item.state),
  reviews: async (client, repo, id) => (await client.get(`/repositories/${repo}/pullrequests/${id}/comments?pagelen=100`)).values.filter((item) => !item.deleted).map(comment)
};
