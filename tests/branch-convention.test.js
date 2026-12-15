import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validBranchName, branchNamePattern, gitRun } from '../src/core/git.js';
import { ruleConfig } from '../src/core/policy.js';
import { branchGate } from '../src/core/governance.js';

async function gitRepoOn(branch) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-branch-'));
  await gitRun(root, ['init', '-b', branch]);
  await gitRun(root, ['config', 'user.email', 't@t.local']);
  await gitRun(root, ['config', 'user.name', 'T']);
  await gitRun(root, ['commit', '--allow-empty', '-m', 'init']);
  return root;
}

test('validBranchName mantém os prefixos gitflow por padrão', () => {
  for (const base of ['main', 'master', 'develop', 'staging', 'HEAD']) assert.equal(validBranchName(base), true);
  assert.equal(validBranchName('feat/nova-coisa'), true);
  assert.equal(validBranchName('release/1.2.0'), true);
  assert.equal(validBranchName('claude/intelligent-volta'), false);
  assert.equal(validBranchName('wip'), false);
});

test('extra_prefixes estende os prefixos aceitos sem afrouxar o formato', () => {
  const config = { enabled: true, extra_prefixes: ['claude'] };
  assert.equal(validBranchName('claude/intelligent-volta', config), true);
  assert.equal(validBranchName('feat/x', config), true);
  // still requires <prefix>/<slug>: a lone prefix or an empty slug stays invalid
  assert.equal(validBranchName('claude', config), false);
  assert.equal(validBranchName('claude/', config), false);
});

test('pattern explícito sobrepõe os defaults; pattern inválido cai no default', () => {
  assert.equal(validBranchName('bugfix/x', { pattern: '^(bugfix)/[a-z0-9-]+$' }), true);
  assert.equal(validBranchName('feat/x', { pattern: '^(bugfix)/[a-z0-9-]+$' }), false);
  // a malformed regex does not break the gate: it falls back to the gitflow default
  assert.equal(validBranchName('feat/x', { pattern: '^(unclosed' }), true);
});

test('branchNamePattern descarta prefixos inseguros (sem injeção de regex)', () => {
  const pattern = branchNamePattern({ extra_prefixes: ['claude', 'a|b', '.*', 42] });
  assert.equal(pattern.test('claude/x'), true);
  assert.equal(pattern.test('a|b/x'), false);
  assert.equal(pattern.test('anything/x'), false);
});

test('ruleConfig devolve o objeto da regra ou {}', () => {
  const policy = { rules: { branch_convention: { enabled: true, extra_prefixes: ['claude'] } } };
  assert.deepEqual(ruleConfig(policy, 'branch_convention'), { enabled: true, extra_prefixes: ['claude'] });
  assert.deepEqual(ruleConfig({ rules: { branch_convention: true } }, 'branch_convention'), {});
  assert.deepEqual(ruleConfig({ rules: {} }, 'branch_convention'), {});
  assert.deepEqual(ruleConfig(undefined, 'branch_convention'), {});
});

test('branchGate aceita branch de cloud-agent quando extra_prefixes inclui claude', async () => {
  const root = await gitRepoOn('claude/intelligent-volta');
  const base = { rules: { branch_convention: { enabled: true } } };
  const withClaude = { rules: { branch_convention: { enabled: true, extra_prefixes: ['claude'] } } };
  assert.equal((await branchGate(root, base)).status, 'failed');
  assert.equal((await branchGate(root, withClaude)).status, 'passed');
});

test('branchGate passa quando branch_convention está desligado', async () => {
  const root = await gitRepoOn('whatever');
  assert.equal((await branchGate(root, { rules: {} })).status, 'passed');
});
