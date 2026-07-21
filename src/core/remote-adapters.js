function safeJson(text) {
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

async function jsonFetch(provider, url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  const data = safeJson(text);
  if (!response.ok) {
    const detail = data.message ?? data.error ?? text.slice(0, 200) ?? response.statusText;
    throw new Error(`${provider}: HTTP ${response.status} — ${detail}`);
  }
  return data;
}

export function validateChangeRequestInput(input) {
  const missing = ['title', 'from', 'to'].filter((key) => !input?.[key]);
  if (missing.length) throw new Error(`change request: campos obrigatórios ausentes: ${missing.join(', ')}`);
}

export async function githubChangeRequest(input) {
  const repo = process.env.NANO_GITHUB_REPO;
  const token = process.env.NANO_GITHUB_TOKEN ?? process.env.NANO_SCM_TOKEN;
  if (!repo || !token) return null;
  validateChangeRequestInput(input);
  return jsonFetch('github', `https://api.github.com/repos/${repo}/pulls`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    body: JSON.stringify({ title: input.title, head: input.from, base: input.to, body: input.body ?? '' })
  });
}

export async function gitlabChangeRequest(input) {
  const project = process.env.NANO_GITLAB_PROJECT_ID;
  const token = process.env.NANO_GITLAB_TOKEN ?? process.env.NANO_SCM_TOKEN;
  const host = process.env.NANO_GITLAB_URL ?? 'https://gitlab.com';
  if (!project || !token) return null;
  validateChangeRequestInput(input);
  return jsonFetch('gitlab', `${host}/api/v4/projects/${encodeURIComponent(project)}/merge_requests`, {
    method: 'POST',
    headers: { 'PRIVATE-TOKEN': token, 'content-type': 'application/json' },
    body: JSON.stringify({ title: input.title, source_branch: input.from, target_branch: input.to, description: input.body ?? '' })
  });
}

export async function bitbucketChangeRequest(input) {
  const workspace = process.env.NANO_BITBUCKET_WORKSPACE;
  const repo = process.env.NANO_BITBUCKET_REPO;
  const token = process.env.NANO_BITBUCKET_TOKEN ?? process.env.NANO_SCM_TOKEN;
  if (!workspace || !repo || !token) return null;
  validateChangeRequestInput(input);
  return jsonFetch('bitbucket', `https://api.bitbucket.org/2.0/repositories/${workspace}/${repo}/pullrequests`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ title: input.title, source: { branch: { name: input.from } }, destination: { branch: { name: input.to } }, description: input.body ?? '' })
  });
}
