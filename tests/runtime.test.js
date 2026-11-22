import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startRuntime } from '../src/core/runtime.js';

function url(server, pathname) {
  return `http://127.0.0.1:${server.address().port}${pathname}`;
}

async function withServer(fn, root = process.cwd()) {
  const server = startRuntime(root, 0, 'token-de-teste');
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

test('POST /receipt ignora check enviado no corpo e registra um check executado no servidor', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-runtime-'));
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'name: x\n');
  await withServer(async (server) => {
    const forged = { status: 'passed', exitCode: 0, checks: [{ name: 'forjado', status: 'passed' }] };
    const response = await fetch(url(server, '/receipt'), { method: 'POST', headers: { authorization: 'Bearer token-de-teste', 'content-type': 'application/json' }, body: JSON.stringify({ skipProjectCommands: true, check: forged }) });
    const body = await response.json();
    const names = (body.check?.checks ?? body.summary?.checks ?? []).map((check) => check.name);
    assert.ok(!names.includes('forjado'), 'check do corpo não pode ir para o receipt');
    assert.ok(names.includes('nano:project'), `esperava o check real, veio: ${names.join(', ')}`);
  }, root);
});
