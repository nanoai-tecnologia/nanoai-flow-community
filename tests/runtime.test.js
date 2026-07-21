import test from 'node:test';
import assert from 'node:assert/strict';
import { startRuntime } from '../src/core/runtime.js';

function url(server, pathname) {
  return `http://127.0.0.1:${server.address().port}${pathname}`;
}

async function withServer(fn) {
  const server = startRuntime(process.cwd(), 0, 'token-de-teste');
  await new Promise((resolve) => server.on('listening', resolve));
  try { await fn(server); } finally { server.close(); }
}

test('GET /health é aberto', async () => {
  await withServer(async (server) => {
    const response = await fetch(url(server, '/health'));
    assert.equal(response.status, 200);
  });
});

test('rotas exigem Bearer token', async () => {
  await withServer(async (server) => {
    const blocked = await fetch(url(server, '/project'));
    assert.equal(blocked.status, 401);
    const wrong = await fetch(url(server, '/project'), { headers: { authorization: 'Bearer errado' } });
    assert.equal(wrong.status, 401);
    const allowed = await fetch(url(server, '/project'), { headers: { authorization: 'Bearer token-de-teste' } });
    assert.equal(allowed.status, 200);
  });
});

test('rota inexistente autenticada retorna 404', async () => {
  await withServer(async (server) => {
    const response = await fetch(url(server, '/nada'), { headers: { authorization: 'Bearer token-de-teste' } });
    assert.equal(response.status, 404);
  });
});
