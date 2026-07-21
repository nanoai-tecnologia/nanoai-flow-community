import { createChangeRequest as createLocalCr } from './work-items.js';
import { bitbucketChangeRequest, githubChangeRequest, gitlabChangeRequest, validateChangeRequestInput } from './remote-adapters.js';

export function providerCapabilities(provider) {
  const base = { workItems: true, changeRequests: true, pipelines: false };
  if (provider === 'local') return { ...base, mode: 'local-first' };
  return { ...base, pipelines: true, mode: 'remote-with-local-fallback' };
}

async function tryRemote(provider, input) {
  if (provider === 'github') return githubChangeRequest(input);
  if (provider === 'gitlab') return gitlabChangeRequest(input);
  if (provider === 'bitbucket') return bitbucketChangeRequest(input);
  return null;
}

export async function createChangeRequest(root, provider, input) {
  validateChangeRequestInput(input);
  const remote = await tryRemote(provider, input);
  if (remote) return { provider, remote, status: 'open' };
  return createLocalCr(root, { ...input, providerFallback: provider });
}
