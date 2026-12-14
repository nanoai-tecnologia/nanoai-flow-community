import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { signingPolicyConfig, listPolicyFiles, policySignatureFindings, verifyPolicyFile, signPolicyFile } from '../src/core/policy-sign.js';
import { tamperGate } from '../src/core/tamper.js';
import { logOverride } from '../src/core/overrides.js';
import { flowProject, put, initGit } from './flow-fixture.js';

// GRD-02: policies assinadas (reuso do C3). As chaves são descartáveis, criadas
// em diretórios temporários; sem ssh-keygen os testes que assinam de verdade são
// pulados com motivo. O caminho fail-closed (negar sem assinatura) não precisa de
// ssh-keygen: a recusa acontece antes de qualquer verificação.

const KEYGEN = spawnSync('ssh-keygen', ['-?'], { encoding: 'utf8' });
const NO_KEYGEN = KEYGEN.error ? `ssh-keygen indisponível (${KEYGEN.error.code}); assinatura não testada nesta máquina` : false;

const SECURITY_ON = 'rules:\n  require_signed_policies:\n    enabled: true\n';
const SECURITY_OFF = 'rules:\n  require_signed_policies:\n    enabled: false\n';

async function throwawayKey(label) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-policy-key-'));
  const key = path.join(dir, 'id_ed25519');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', label, '-f', key]);
  return { key, signer: `${label} namespaces="nano-policy" ${(await readFile(`${key}.pub`, 'utf8')).trim()}\n` };
}

test('flag desligada: policies sem assinatura não geram achado', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/security.yml', SECURITY_OFF);
  assert.deepEqual(await policySignatureFindings(root), []);
});

test('fail-closed: com a flag ligada e sem assinatura, cada policy vira policy-sig-invalid', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/security.yml', SECURITY_ON);
  await put(root, '.nano/policies/architecture.yml', 'rules: {}\n');
  const findings = await policySignatureFindings(root);
  assert.deepEqual(findings.map((item) => item.file).sort(), [
    '.nano/policies/architecture.yml',
    '.nano/policies/quality.yml',
    '.nano/policies/security.yml'
  ]);
  assert.ok(findings.every((item) => item.kind === 'policy-sig-invalid'));
  assert.match(findings[0].detail, /sem assinatura/);
});

test('fail-closed: assinatura presente mas sem allowed_signers é recusada', async () => {
  const root = await flowProject();
  await put(root, '.nano/policies/security.yml', SECURITY_ON);
  await put(root, '.nano/policies/sig/quality.yml.sig', 'assinatura qualquer\n');
  const verdict = await verifyPolicyFile(root, '.nano/policies/quality.yml', await signingPolicyConfig(root));
  assert.equal(verdict.valid, false);
  assert.match(verdict.reason, /allowed_signers|signatários/);
});

test('listPolicyFiles cobre policies + permissions.yml e ignora sig/ e allowed_signers', async () => {
  const root = await flowProject({ permissions: 'autonomy:\n  can_write: true\n' });
  await put(root, '.nano/policies/security.yml', SECURITY_ON);
  await put(root, '.nano/policies/allowed_signers', 'signatário\n');
  await put(root, '.nano/policies/sig/quality.yml.sig', 'assinatura\n');
  assert.deepEqual(await listPolicyFiles(root), [
    '.nano/permissions.yml',
    '.nano/policies/quality.yml',
    '.nano/policies/security.yml'
  ]);
});

test('assinada e verificada: policy intacta passa; byte alterado ou signatário estranho recusa', { skip: NO_KEYGEN }, async () => {
  const alice = await throwawayKey('alice');
  const root = await flowProject();
  await put(root, '.nano/policies/security.yml', SECURITY_ON);
  await put(root, '.nano/policies/allowed_signers', alice.signer);
  for (const rel of await listPolicyFiles(root)) {
    const result = await signPolicyFile(root, rel, alice.key);
    assert.equal(result.status, 'signed', result.reason);
  }
  assert.deepEqual(await policySignatureFindings(root), []);

  // Um byte alterado depois da assinatura: a assinatura não confere mais.
  await put(root, '.nano/policies/quality.yml', 'rules:\n  min_coverage:\n    enabled: false\n');
  const tampered = await policySignatureFindings(root);
  assert.deepEqual(tampered.map((item) => item.file), ['.nano/policies/quality.yml']);
  assert.match(tampered[0].detail, /não confere/);

  // Trocar os signatários por um estranho recusa toda policy assinada.
  const mallory = await throwawayKey('mallory');
  await put(root, '.nano/policies/allowed_signers', mallory.signer);
  const foreign = await policySignatureFindings(root);
  assert.ok(foreign.length >= 2);
  assert.ok(foreign.every((item) => item.kind === 'policy-sig-invalid'));
});

test('tamperGate reprova com policy-sig-invalid sob require_signed_policies e override humano libera', async () => {
  const root = await flowProject({ git: false });
  await put(root, '.nano/policies/security.yml', SECURITY_ON);
  initGit(root);

  const gate = await tamperGate(root);
  assert.equal(gate.status, 'failed');
  const found = gate.findings.map((item) => `${item.kind}:${item.file}`);
  assert.ok(found.includes('policy-sig-invalid:.nano/policies/security.yml'));
  assert.ok(found.includes('policy-sig-invalid:.nano/policies/quality.yml'));

  // Um humano aceita explicitamente o bootstrap sem chave (mesmo mecanismo de override).
  await logOverride(root, 'bootstrap sem chave', { issue: 'ISSUE-1', finding: 'policy-sig-invalid:.nano/policies/quality.yml' });
  await logOverride(root, 'bootstrap sem chave', { issue: 'ISSUE-1', finding: 'policy-sig-invalid:.nano/policies/security.yml' });
  const after = await tamperGate(root, { issue: 'ISSUE-1' });
  assert.equal(after.status, 'passed');
  assert.ok(after.released >= 2);
});

test('sem flag e sem git o gate segue passando com motivo', async () => {
  const root = await flowProject({ git: false });
  const gate = await tamperGate(root);
  assert.equal(gate.status, 'passed');
  assert.match(gate.message, /sem git/);
});
