import { createChangeRequest as createLocalCr } from './work-items.js';
import { bitbucketChangeRequest, githubChangeRequest, gitlabChangeRequest, validateChangeRequestInput } from './remote-adapters.js';
import { detectEdition } from './edition.js';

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

// Remote change requests (opened on the project's SCM) are an Enterprise
// offering (umbrella ADR 0008 §4). Community keeps the capability with the
// local record and says why the remote provider was not used.
export async function createChangeRequest(root, provider, input) {
  validateChangeRequestInput(input);
  if (provider !== 'local' && detectEdition(root) === 'community') {
    const local = await createLocalCr(root, { ...input, providerFallback: provider });
    return { ...local, notice: `change request remoto (${provider}) é recurso da edição Enterprise; registrado localmente.` };
  }
  const remote = await tryRemote(provider, input);
  if (remote) return { provider, remote, status: 'open' };
  return createLocalCr(root, { ...input, providerFallback: provider });
}
