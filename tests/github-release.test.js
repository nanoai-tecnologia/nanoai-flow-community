// tools/github-release.mjs replaces `gh release create` in the release job.
// A fake fetch plays the GitHub REST API so the tests cover what the job
// relies on: tag check, create vs reuse, asset replace on re-run, errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { githubClient, publishRelease } from '../tools/github-release.mjs';

const UPLOAD = 'https://uploads.github.com/repos/o/r/releases/7/assets{?name,label}';

function fakeApi({ tagExists = true, release = null, failOn = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, url, contentType: init.headers['content-type'], auth: init.headers.authorization, size: init.body?.length });
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body ?? {}) });
    if (failOn && url.includes(failOn)) return reply(422, { message: 'Validation Failed' });
    if (url.endsWith('/git/ref/tags/v1.6.0')) return tagExists ? reply(200, { ref: 'refs/tags/v1.6.0' }) : reply(404, {});
    if (url.endsWith('/releases/tags/v1.6.0')) return release ? reply(200, release) : reply(404, {});
    if (url.endsWith('/releases') && init.method === 'POST') return reply(201, { id: 7, html_url: 'https://github.com/o/r/releases/tag/v1.6.0', upload_url: UPLOAD, assets: [] });
    if (init.method === 'DELETE') return reply(204, null);
    if (url.startsWith('https://uploads.github.com/')) return reply(201, { id: 99 });
    return reply(404, {});
  };
  return { calls, request: githubClient({ token: 't0k', repo: 'o/r', fetchImpl }) };
}

async function assetFiles() {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-release-'));
  const tgz = path.join(dir, 'nano-flow-1.6.0.tgz');
  const sums = path.join(dir, 'checksums.txt');
  await writeFile(tgz, 'tarball');
  await writeFile(sums, 'abc  nano-flow-1.6.0.tgz\n');
  return [tgz, sums];
}

test('cria a release com notas geradas e envia os assets como octet-stream', async () => {
  const api = fakeApi();
  const result = await publishRelease({ tag: 'v1.6.0', files: await assetFiles(), request: api.request });
  assert.equal(result.created, true);
  assert.equal(result.url, 'https://github.com/o/r/releases/tag/v1.6.0');
  assert.deepEqual(result.assets.map((asset) => asset.name), ['nano-flow-1.6.0.tgz', 'checksums.txt']);
  const create = api.calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases'));
  assert.equal(create.contentType, 'application/json');
  const uploads = api.calls.filter((call) => call.url.startsWith('https://uploads.github.com/'));
  assert.deepEqual(uploads.map((call) => new URL(call.url).search), ['?name=nano-flow-1.6.0.tgz', '?name=checksums.txt']);
  assert.ok(uploads.every((call) => call.contentType === 'application/octet-stream' && call.size > 0));
  assert.ok(api.calls.every((call) => call.auth === 'Bearer t0k'));
});

test('re-execução reaproveita a release e substitui asset de mesmo nome', async () => {
  const release = { id: 7, html_url: 'https://github.com/o/r/releases/tag/v1.6.0', upload_url: UPLOAD, assets: [{ id: 41, name: 'checksums.txt' }] };
  const api = fakeApi({ release });
  const result = await publishRelease({ tag: 'v1.6.0', files: await assetFiles(), request: api.request });
  assert.equal(result.created, false);
  assert.deepEqual(result.assets, [{ name: 'nano-flow-1.6.0.tgz', replaced: false }, { name: 'checksums.txt', replaced: true }]);
  assert.ok(!api.calls.some((call) => call.method === 'POST' && call.url.endsWith('/releases')));
  assert.ok(api.calls.some((call) => call.method === 'DELETE' && call.url.endsWith('/releases/assets/41')));
});

test('tag inexistente falha antes de criar release (equivalente ao --verify-tag)', async () => {
  const api = fakeApi({ tagExists: false });
  await assert.rejects(publishRelease({ tag: 'v1.6.0', files: [], request: api.request }), /tag v1\.6\.0 não existe/);
  assert.equal(api.calls.length, 1);
});

test('erro HTTP da API vira mensagem com método, caminho e status; tag ausente é recusada', async () => {
  const api = fakeApi({ failOn: '/releases/tags/' });
  await assert.rejects(publishRelease({ tag: 'v1.6.0', files: [], request: api.request }), /GitHub GET \/releases\/tags\/v1\.6\.0: HTTP 422/);
  await assert.rejects(publishRelease({ tag: '', files: [], request: api.request }), /informe a tag/);
});
