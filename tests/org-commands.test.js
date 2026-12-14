import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseOrgCommands, mergeDenyRules, requireSignedPolicies, listOrgCommandFiles,
  findProjectRoot, verifyOrgSignature, resolveBashGate, POLICY_NAMESPACE
} from '../src/core/org-commands.js';

// GRD-03 mechanism (umbrella ADR 0012): o bash-gate aplica, em runtime, pacotes
// de comando da organização ASSINADOS instalados pelo overlay Enterprise
// (.nano/policies/org-commands.*.yml + .sig). A assinatura reusa o contrato do
// GRD-02 (ssh-keygen -Y, namespace nano-policy, allowed_signers). Sem ssh-keygen
// os testes que assinam de verdade são pulados; o caminho fail-closed (negar sem
// assinatura) não precisa de ssh-keygen: a recusa vem antes de qualquer verify.

const KEYGEN = spawnSync('ssh-keygen', ['-?'], { encoding: 'utf8' });
const NO_KEYGEN = KEYGEN.error ? `ssh-keygen indisponível (${KEYGEN.error.code}); assinatura não testada nesta máquina` : false;

const BASE = [
  { name: 'rm-rf', re: /\brm\b.*-rf/i, message: 'rm -rf', ask: false },
  { name: 'git-force-push', re: /git push --force/i, message: 'force push', ask: true }
];

const SECURITY_ON = 'rules:\n  require_signed_policies:\n    enabled: true\n';
const SECURITY_OFF = 'rules:\n  require_signed_policies:\n    enabled: false\n';
const PKG = 'commands:\n  tf-prod:\n    pattern: terraform\\s+apply\n    action: ask\n    message: apply em prod requer humano\n  git-force-push:\n    pattern: git push --force\n    action: deny\n    message: force proibido pela org\n';

function project() {
  const root = mkdtempSync(path.join(tmpdir(), 'nano-org-'));
  mkdirSync(path.join(root, '.nano', 'policies', 'sig'), { recursive: true });
  return root;
}
const put = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

function throwawayKey(root, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nano-org-key-'));
  const key = path.join(dir, 'id_ed25519');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', label, '-f', key]);
  const pub = readFileSync(`${key}.pub`, 'utf8').trim();
  put(root, '.nano/policies/allowed_signers', `${label} namespaces="${POLICY_NAMESPACE}" ${pub}\n`);
  return key;
}

function sign(root, rel, key) {
  const text = readFileSync(path.join(root, rel), 'utf8');
  const out = execFileSync('ssh-keygen', ['-Y', 'sign', '-q', '-f', key, '-n', POLICY_NAMESPACE], { input: text, encoding: 'utf8' });
  put(root, `.nano/policies/sig/${path.basename(rel)}.sig`, out);
}

test('parseOrgCommands lê o mapa de comandos e normaliza ação/mensagem', () => {
  const rules = parseOrgCommands(PKG);
  assert.deepEqual(rules.map((r) => r.name), ['tf-prod', 'git-force-push']);
  const tf = rules.find((r) => r.name === 'tf-prod');
  assert.equal(tf.ask, true);
  assert.equal(tf.re.source, 'terraform\\s+apply');
  assert.equal(tf.org, true);
  assert.equal(rules.find((r) => r.name === 'git-force-push').ask, false);
});

test('parseOrgCommands ignora entrada sem pattern, regex inválida; ação ausente vira deny', () => {
  const rules = parseOrgCommands('commands:\n  sempattern:\n    action: deny\n    message: x\n  ruim:\n    pattern: "([a"\n    action: deny\n  semaction:\n    pattern: foo\n    message: bar\n');
  assert.deepEqual(rules.map((r) => r.name), ['semaction']);
  assert.equal(rules[0].ask, false); // sem action => deny (mais estrito)
  assert.equal(rules[0].message, 'bar');
});

test('parseOrgCommands usa mensagem padrão quando ausente', () => {
  const [rule] = parseOrgCommands('commands:\n  x:\n    pattern: foo\n    action: ask\n');
  assert.match(rule.message, /restrito pela organização \(x\)/);
});

test('mergeDenyRules é aditivo: nunca remove local, deny>ask vence, novo nome é anexado', () => {
  const org = [
    { name: 'git-force-push', re: /z/, message: 'org diz deny', ask: false, org: true },
    { name: 'tf-prod', re: /t/, message: 'novo', ask: true, org: true }
  ];
  const merged = mergeDenyRules(BASE, org);
  assert.equal(merged.length, 3);
  const force = merged.find((r) => r.name === 'git-force-push');
  assert.equal(force.ask, false, 'ask local vira deny quando a org endurece');
  assert.equal(force.message, 'force push', 'mantém a regra local, não a substitui');
  assert.ok(merged.find((r) => r.name === 'tf-prod' && r.ask === true), 'novo nome anexado');
  assert.ok(merged.find((r) => r.name === 'rm-rf'), 'regra local intacta');
});

test('mergeDenyRules nunca enfraquece um deny local para ask', () => {
  const merged = mergeDenyRules(BASE, [{ name: 'rm-rf', re: /x/, message: 'org', ask: true, org: true }]);
  assert.equal(merged.find((r) => r.name === 'rm-rf').ask, false);
});

test('requireSignedPolicies lê a flag (ligada/desligada/ausente)', () => {
  const on = project(); put(on, '.nano/policies/security.yml', SECURITY_ON);
  const off = project(); put(off, '.nano/policies/security.yml', SECURITY_OFF);
  const none = project();
  assert.equal(requireSignedPolicies(on), true);
  assert.equal(requireSignedPolicies(off), false);
  assert.equal(requireSignedPolicies(none), false);
});

test('listOrgCommandFiles pega só org-commands.*.yml, ordenado, ignorando o resto', () => {
  const root = project();
  put(root, '.nano/policies/org-commands.b.yml', 'commands: {}\n');
  put(root, '.nano/policies/org-commands.a.yml', 'commands: {}\n');
  put(root, '.nano/policies/security.yml', SECURITY_ON);
  put(root, '.nano/policies/org-commands.yml', 'commands: {}\n'); // sem o segmento do meio: ignorado
  assert.deepEqual(listOrgCommandFiles(root), [
    '.nano/policies/org-commands.a.yml',
    '.nano/policies/org-commands.b.yml'
  ]);
});

test('findProjectRoot sobe até .nano e respeita CLAUDE_PROJECT_DIR', () => {
  const root = project();
  const sub = path.join(root, 'a', 'b');
  mkdirSync(sub, { recursive: true });
  assert.equal(findProjectRoot(sub, {}), root);
  assert.equal(findProjectRoot(sub, { CLAUDE_PROJECT_DIR: '/forced' }), '/forced');
});

test('resolveBashGate: flag desligada com pacote presente => base, sem bloqueio (blast radius zero)', () => {
  const root = project();
  put(root, '.nano/policies/security.yml', SECURITY_OFF);
  put(root, '.nano/policies/org-commands.acme.yml', PKG);
  const gate = resolveBashGate(BASE, root);
  assert.equal(gate.blocked, null);
  assert.deepEqual(gate.rules, BASE);
});

test('resolveBashGate: flag ligada sem pacote => base, sem bloqueio', () => {
  const root = project();
  put(root, '.nano/policies/security.yml', SECURITY_ON);
  const gate = resolveBashGate(BASE, root);
  assert.equal(gate.blocked, null);
  assert.deepEqual(gate.rules, BASE);
});

test('resolveBashGate: flag ligada + pacote sem assinatura => fail-closed (bloqueia)', () => {
  const root = project();
  put(root, '.nano/policies/security.yml', SECURITY_ON);
  put(root, '.nano/policies/org-commands.acme.yml', PKG);
  const gate = resolveBashGate(BASE, root);
  assert.equal(gate.blocked.file, '.nano/policies/org-commands.acme.yml');
  assert.match(gate.blocked.reason, /sem assinatura/);
  assert.deepEqual(gate.rules, BASE, 'sob bloqueio, mantém as regras base para não vazar');
});

test('verifyOrgSignature é fail-closed sem assinatura e sem allowed_signers', () => {
  const root = project();
  put(root, '.nano/policies/org-commands.acme.yml', PKG);
  const signers = path.join(root, '.nano/policies/allowed_signers');
  assert.match(verifyOrgSignature(root, '.nano/policies/org-commands.acme.yml', signers).reason, /sem assinatura/);
  put(root, '.nano/policies/sig/org-commands.acme.yml.sig', 'assinatura qualquer\n');
  assert.match(verifyOrgSignature(root, '.nano/policies/org-commands.acme.yml', signers).reason, /allowed_signers|signatários/);
});

test('assinado e verificado: pacote íntegro agrega; byte alterado ou signatário estranho recusa', { skip: NO_KEYGEN }, () => {
  const root = project();
  put(root, '.nano/policies/security.yml', SECURITY_ON);
  const key = throwawayKey(root, 'alice');
  put(root, '.nano/policies/org-commands.acme.yml', PKG);
  sign(root, '.nano/policies/org-commands.acme.yml', key);

  const ok = resolveBashGate(BASE, root);
  assert.equal(ok.blocked, null, 'assinatura válida não bloqueia');
  assert.ok(ok.rules.find((r) => r.name === 'tf-prod'), 'pacote verificado foi agregado');
  assert.equal(ok.rules.find((r) => r.name === 'git-force-push').ask, false, 'org endureceu ask->deny');

  // Um byte a mais depois de assinar: a assinatura não confere => fail-closed.
  writeFileSync(path.join(root, '.nano/policies/org-commands.acme.yml'), `${PKG}# drift\n`);
  assert.ok(resolveBashGate(BASE, root).blocked, 'conteúdo alterado é recusado');
});

test('assinatura de signatário fora de allowed_signers é recusada', { skip: NO_KEYGEN }, () => {
  const root = project();
  put(root, '.nano/policies/security.yml', SECURITY_ON);
  const alice = throwawayKey(root, 'alice');
  put(root, '.nano/policies/org-commands.acme.yml', PKG);
  sign(root, '.nano/policies/org-commands.acme.yml', alice);
  // Troca os signatários permitidos por um estranho (mallory): recusa.
  throwawayKey(root, 'mallory');
  const gate = resolveBashGate(BASE, root);
  assert.ok(gate.blocked, 'signatário não confiável é fail-closed');
});
