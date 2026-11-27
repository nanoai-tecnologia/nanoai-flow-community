import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createChangeRequest, validateChangeRequestInput } from '../src/core/scm.js';
import { parseRemote } from '../src/core/scm-resolve.js';

// Was "github adapter retorna null sem credenciais" (remote-adapters.js, removed):
// the same guarantee on the new surface — no credential, no remote call, local record.
test('github sem credenciais não chama a rede e cai no registro local com a dica', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-cr-'));
  const fetch = () => { throw new Error('não devia chamar a rede'); };
  const deps = { env: {}, remote: parseRemote('https://github.com/acme/app.git'), cli: async () => null, fetch };
  const cr = await createChangeRequest(dir, 'github', { title: 't', from: 'a', to: 'b' }, deps);
  assert.equal(cr.status, 'open');
  assert.match(cr.file, /change-requests/);
  assert.match(cr.notice, /github sem credencial: defina NANO_GITHUB_TOKEN/);
});

test('validateChangeRequestInput exige title, from e to', () => {
  assert.throws(() => validateChangeRequestInput({ title: 'x' }), /from, to/);
  assert.throws(() => validateChangeRequestInput({}), /title, from, to/);
  assert.doesNotThrow(() => validateChangeRequestInput({ title: 't', from: 'a', to: 'b' }));
});

test('createChangeRequest valida input antes de qualquer provider', async () => {
  await assert.rejects(() => createChangeRequest('.', 'github', { title: 'só título' }), /obrigat/);
});

test('createChangeRequest local grava CR em .nano/change-requests', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-cr-'));
  const cr = await createChangeRequest(dir, 'local', { title: 't', from: 'a', to: 'b' });
  assert.equal(cr.status, 'open');
  assert.match(cr.file, /change-requests/);
});
