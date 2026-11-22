#!/usr/bin/env node
// Creates (or reuses) the GitHub Release of an existing tag and uploads its
// assets through the REST API. The release job used `gh release create`, but
// the self-hosted runners do not all have the GitHub CLI: Node (already set up
// by the job) and fetch are enough. Safe to re-run: an existing release is
// reused and an asset with the same name is replaced.
//
// Usage: GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/repo node tools/github-release.mjs <tag> <file...>
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const API = 'https://api.github.com';

export function githubClient({ token, repo, fetchImpl = globalThis.fetch, api = API }) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'nano-release' };
  return async function request(method, url, { body, contentType, allow404 = false } = {}) {
    const target = url.startsWith('https://') ? url : `${api}/repos/${repo}${url}`;
    const response = await fetchImpl(target, { method, body, headers: contentType ? { ...headers, 'content-type': contentType } : headers });
    if (allow404 && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub ${method} ${url}: HTTP ${response.status} ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };
}

async function findOrCreateRelease(request, tag) {
  const ref = await request('GET', `/git/ref/tags/${encodeURIComponent(tag)}`, { allow404: true });
  if (!ref) throw new Error(`a tag ${tag} não existe no repositório`);
  const existing = await request('GET', `/releases/tags/${encodeURIComponent(tag)}`, { allow404: true });
  if (existing) return { release: existing, created: false };
  const body = JSON.stringify({ tag_name: tag, name: tag, generate_release_notes: true });
  return { release: await request('POST', '/releases', { body, contentType: 'application/json' }), created: true };
}

async function uploadAsset(request, release, file) {
  const name = path.basename(file);
  const previous = (release.assets ?? []).find((asset) => asset.name === name);
  if (previous) await request('DELETE', `/releases/assets/${previous.id}`);
  const uploadUrl = `${release.upload_url.replace(/\{.*\}$/, '')}?name=${encodeURIComponent(name)}`;
  await request('POST', uploadUrl, { body: await readFile(file), contentType: 'application/octet-stream' });
  return { name, replaced: Boolean(previous) };
}

export async function publishRelease({ tag, files, request }) {
  if (!tag) throw new Error('informe a tag (ex.: v1.6.0)');
  const { release, created } = await findOrCreateRelease(request, tag);
  const assets = [];
  for (const file of files) assets.push(await uploadAsset(request, release, file));
  return { url: release.html_url, created, assets };
}

async function main([tag, ...files]) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = process.env;
  if (!token || !repo) throw new Error('GITHUB_TOKEN e GITHUB_REPOSITORY são obrigatórios');
  const result = await publishRelease({ tag, files, request: githubClient({ token, repo }) });
  console.log(JSON.stringify(result, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
