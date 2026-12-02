import test from 'node:test';
import assert from 'node:assert/strict';
import { httpClient } from '../src/core/scm-http.js';
import { fakeFetch, reply, seq } from './scm-fakes.js';

// Spec 008, F8b: resiliência (retry/backoff com Retry-After, só em verbo
// seguro) e GET condicional (ETag) do cliente HTTP do SCM.

const bearer = { scheme: 'bearer', secret: 'tok' };
const client = (fetch, extra = {}) => {
  const slept = [];
  const c = httpClient({ provider: 'github', baseUrl: 'https://api.github.com', credential: bearer, allow: () => {}, fetchImpl: fetch, sleep: async (ms) => { slept.push(ms); }, ...extra });
  return { c, slept };
};

test('GET repete em 429 honrando Retry-After e devolve o corpo do sucesso', async () => {
  const { fetch, calls } = fakeFetch({ 'GET /x': seq(reply(429, { message: 'slow' }, undefined, { retryAfter: 2 }), { ok: true }) });
  const { c, slept } = client(fetch);
  assert.deepEqual(await c.get('/x'), { ok: true });
  assert.deepEqual([calls.length, slept], [2, [2000]]);
});

test('GET em 5xx esgota maxRetries e then falha', async () => {
  const { fetch, calls } = fakeFetch({ 'GET /x': reply(503, { message: 'down' }) });
  const { c, slept } = client(fetch, { maxRetries: 2 });
  await assert.rejects(() => c.get('/x'), /HTTP 503/);
  assert.deepEqual([calls.length, slept.length], [3, 2], 'tentativa inicial + 2 retries');
});

test('POST repete em 429 (rejeitado antes de rodar) mas nunca em 5xx (pode ter rodado)', async () => {
  const on429 = fakeFetch({ 'POST /pulls': seq(reply(429, {}, undefined, { retryAfter: 0 }), { number: 5 }) });
  const { c } = client(on429.fetch);
  assert.deepEqual(await c.post('/pulls', { t: 1 }), { number: 5 });
  assert.equal(on429.calls.length, 2);
  const on500 = fakeFetch({ 'POST /pulls': reply(500, { message: 'boom' }) });
  const { c: c2 } = client(on500.fetch);
  await assert.rejects(() => c2.post('/pulls', { t: 1 }), /HTTP 500/);
  assert.equal(on500.calls.length, 1, 'escrita que pode ter rodado não repete');
});

test('getIf: 304 volta notModified sem corpo; 200 traz etag e dados e manda If-None-Match', async () => {
  const notmod = fakeFetch({ 'GET /runs': reply(304, {}, undefined, { etag: 'W/"a"' }) });
  const { c } = client(notmod.fetch);
  assert.deepEqual(await c.getIf('/runs', 'W/"a"'), { notModified: true });
  assert.equal(notmod.calls[0].headers['if-none-match'], 'W/"a"');
  const fresh = fakeFetch({ 'GET /runs': reply(200, { state: 'green' }, undefined, { etag: 'W/"b"' }) });
  const { c: c2 } = client(fresh.fetch);
  assert.deepEqual(await c2.getIf('/runs'), { notModified: false, etag: 'W/"b"', data: { state: 'green' } });
  assert.equal(fresh.calls[0].headers['if-none-match'], undefined, 'sem etag não manda If-None-Match');
});
