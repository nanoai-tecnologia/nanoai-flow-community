import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Minimal project where the full flow (start → check → accept → receipt) can
// pass: catalog with a check that always succeeds, a ready issue and git.

export function readyIssue(overrides = {}) {
  return {
    id: 'ISSUE-1', title: 'Ajuste de texto', state: 'open', column: 'Ready', milestone: 'M1',
    labels: ['feat'], requirementIds: ['REQ-1'],
    acceptanceCriteria: [{ id: 'CA-1', text: 'texto ajustado', checked: false }],
    ...overrides
  };
}

export function traceInput(issue = readyIssue()) {
  return {
    schemaVersion: '1.0',
    requirements: [{ id: 'REQ-1', text: 'Texto' }],
    milestones: [{ id: 'M1', title: 'MVP', issueIds: [issue.id] }],
    issues: [issue],
    workflow: { sequence: ['Backlog', 'Ready', 'Doing', 'Done'], doingStates: ['doing'] }
  };
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
}

export function commitAll(root, message = 'init') {
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
}

export function initGit(root) {
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.email', 't@t']);
  git(root, ['config', 'user.name', 't']);
  return commitAll(root);
}

async function put(root, rel, text) {
  await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
  await writeFile(path.join(root, rel), text);
}

export async function flowProject({ requireProof = false, issue, permissions, ceremony, git: withGit = true } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-flow-'));
  const proof = requireProof ? '  require_verification_proof:\n    enabled: true\n' : '';
  await put(root, '.nano/project.yml', 'name: x\n');
  await put(root, '.nano/neutrality.yml', 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await put(root, '.nano/observability.yml', 'schema_version: 1.0\nrequired: false\nreason: Projeto de teste.\n');
  await put(root, '.nano/policies/quality.yml', `schema_version: 1.0\nrules:\n${proof}`);
  await put(root, '.nano/commands.yml', 'commands:\n  check:\n    command: node -e "process.exit(0)"\n    safe: true\n');
  await put(root, '.nano/trace-input.json', JSON.stringify(traceInput(issue)));
  await put(root, '.gitignore', '.nano/receipts/\n.nano/state/\nTRACE.*\nACCEPTANCE.*\nSTART.*\n');
  if (permissions) await put(root, '.nano/permissions.yml', permissions);
  if (ceremony) await put(root, '.nano/policies/ceremony.yml', ceremony);
  await put(root, 'src/app.js', 'export const answer = 42;\n');
  if (withGit) initGit(root);
  return root;
}

export { put };
