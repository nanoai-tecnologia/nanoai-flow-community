import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { trace } from '../src/core/trace.js';
import { accept } from '../src/core/accept.js';
import { generateReceipt } from '../src/core/receipt.js';
import { receiptCheck } from '../src/core/checks.js';

// The receipt records a check it is handed; run it the way the flow does.
const receiptOf = async (dir, options) => generateReceipt(dir, { ...options, check: await receiptCheck(dir, options) });
import { resolveProjectPath } from '../src/core/path-sandbox.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-trace-accept-'));
const DEFAULT_COMMANDS = 'commands:\n  check:\n    command: node -e "process.exit(0)"\n    safe: true\n';

async function prepare(root, input, commands = DEFAULT_COMMANDS) {
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'project:\n  name: test\n');
  await writeFile(path.join(root, '.nano', 'commands.yml'), commands);
  await writeFile(path.join(root, '.nano', 'trace-input.json'), JSON.stringify(input, null, 2));
}

function baseInput() {
  return {
    schemaVersion: '1.0', provider: 'local',
    requirements: [{ id: 'REQ-1', text: 'Login' }],
    milestones: [{ id: 'M1', title: 'MVP', state: 'open' }], issues: [],
    workflow: { sequence: ['Planning', 'Doing', 'Review', 'Done'], requiredLabels: ['type:feature'], doingStates: ['doing'], doneStates: ['done', 'closed'], branchPattern: '^(feat|fix)/' }
  };
}

function falseGreenIssue() {
  return {
    id: 'I1', title: 'Login', state: 'closed', column: 'Planning', requirementIds: ['REQ-1'], milestone: 'M1',
    labels: ['type:feature'], assignees: [], changeRequests: [],
    acceptanceCriteria: [{ id: 'CA-1', text: 'Teste real', checked: true, testCommand: 'rm -rf /' }]
  };
}

function validIssue() {
  return {
    id: 'I1', title: 'Login', state: 'done', column: 'Done', requirementIds: ['REQ-1'], milestone: 'M1',
    labels: ['type:feature'], assignees: ['dev'],
    changeRequests: [{ id: 'CR-1', sourceBranch: 'feat/login', state: 'merged' }],
    acceptanceCriteria: [{ id: 'CA-1', text: 'Smoke', checked: true, testCommandRef: 'acceptance_smoke' }]
  };
}

function acceptanceCommands() {
  return `${DEFAULT_COMMANDS}  acceptance_smoke:\n    command: node -e "process.exit(0)"\n    safe: true\n`;
}

async function traceScenario() {
  const root = await dir();
  await prepare(root, baseInput());
  return { root, report: await trace(root) };
}

async function falseGreenScenario() {
  const root = await dir();
  const input = baseInput();
  input.issues = [falseGreenIssue()];
  await prepare(root, input);
  return accept(root);
}

async function validAcceptanceScenario(options = {}) {
  const root = await dir();
  const input = baseInput();
  input.issues = [validIssue()];
  await prepare(root, input, acceptanceCommands());
  return accept(root, options);
}

test('trace detecta requisito sem issue e gera JSON como fonte de verdade', async () => {
  const { root, report } = await traceScenario();
  assert.equal(report.status, 'failed');
  assert.equal(report.summary.coveragePercent, 0);
  assert.ok(report.gaps.some((item) => item.kind === 'requirement-without-issue'));
  const saved = JSON.parse(await readFile(path.join(root, 'TRACE.json'), 'utf8'));
  assert.equal(saved.capability, 'trace');
  assert.equal(saved.schemaVersion, '1.0');
});

test('accept bloqueia falso verde e ignora shell arbitrário no input', async () => {
  const report = await falseGreenScenario();
  const kinds = new Set(report.gaps.map((item) => item.kind));
  for (const kind of ['closed-without-change-request', 'stale-column', 'started-without-assignee', 'acceptance-unverified']) assert.ok(kinds.has(kind));
  assert.equal(report.evidence[0].status, 'missing-test');
  assert.equal(report.evidence[0].commandRef, null);
});

test('accept verifica comando cadastrado no catálogo', async () => {
  const report = await validAcceptanceScenario();
  assert.equal(report.status, 'passed');
  assert.equal(report.evidence[0].status, 'verified');
  assert.equal(report.summary.verifiedCriteria, 1);
  assert.equal(report.summary.declaredCriteria, 0);
});

test('accept roda uma vez o comando que vários critérios citam', async () => {
  const root = await dir();
  const input = baseInput();
  const criteria = ['CA-1', 'CA-2', 'CA-3'].map((id) => ({ id, text: id, checked: true, testCommandRef: 'acceptance_count' }));
  input.issues = [{ ...validIssue(), acceptanceCriteria: criteria }];
  const count = `node -e "require('fs').appendFileSync('tally.txt', 'x')"`;
  await prepare(root, input, `${DEFAULT_COMMANDS}  acceptance_count:\n    command: ${count}\n    safe: true\n`);
  const report = await accept(root);
  assert.equal(report.status, 'passed');
  assert.equal(report.summary.verifiedCriteria, 3);
  assert.equal(await readFile(path.join(root, 'tally.txt'), 'utf8'), 'x');
});

test('accept --no-tests valida referência sem declarar execução', async () => {
  const report = await validAcceptanceScenario({ runTests: false });
  assert.equal(report.status, 'passed');
  assert.equal(report.evidence[0].status, 'declared');
  assert.equal(report.summary.verifiedCriteria, 0);
  assert.equal(report.summary.declaredCriteria, 1);
});

test('sandbox bloqueia path traversal e path absoluto externo', async () => {
  const root = await dir();
  assert.throws(() => resolveProjectPath(root, '../fora.txt'), /fora da raiz/);
  assert.throws(() => resolveProjectPath(root, path.resolve(root, '..', 'fora.txt')), /fora da raiz/);
  assert.equal(resolveProjectPath(root, 'src/file.js'), path.join(root, 'src', 'file.js'));
});

test('receipt não persiste caminho absoluto e inclui capabilities', async () => {
  const root = await dir();
  const input = baseInput();
  input.requirements = [];
  input.milestones = [];
  await prepare(root, input);
  const receipt = await receiptOf(root, { skipProjectCommands: true });
  const lineText = await readFile(path.join(root, '.nano', 'receipts', 'receipts.jsonl'), 'utf8');
  assert.ok(!lineText.includes(path.resolve(root)) && !JSON.stringify(receipt).includes(path.resolve(root)));
  const summary = JSON.parse(lineText.trim().split(/\r?\n/).at(-1));
  assert.equal(summary.schemaVersion, '1.2'); // receipt 1.2 (spec 007) is additive over 1.1, itself additive over 1.0
  assert.ok(summary.capabilities.trace && summary.capabilities.accept);
  assert.ok(Array.isArray(summary.evidence));
});
