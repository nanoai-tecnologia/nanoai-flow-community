import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callTool } from '../src/core/mcp.js';
import { accept } from '../src/core/accept.js';
import { project } from './affected-fixture.js';

// Two costs the spec 007 eval found in the flow: `affected` dropped on the
// command action (the full suite ran instead of the subset), and an accept
// that passed with no criterion marked, then failed one gap per call.

delete process.env.NANO_SLOT_HELD;
const CLI = fileURLToPath(new URL('../bin/nanoctl.js', import.meta.url));

test('nano_check { action: "command", affected: true } roda só os testes afetados e diz o plano', async () => {
  const dir = await project();
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  const subset = await callTool(dir, 'nano_check', { action: 'command', name: 'test', affected: true });
  assert.equal(subset.ok, true);
  assert.match(subset.stdout, /ran:tests\/a\.test\.js/);
  assert.deepEqual(subset.affected, { mode: 'affected', tests: ['tests/a.test.js'], fallbackReason: null });
  assert.equal(subset.reused, undefined, 'a execução afetada é desta chamada, não reuso');
  const full = await callTool(dir, 'nano_check', { action: 'command', name: 'test' });
  assert.match(full.stdout, /ran:all/);
  assert.equal(full.affected, undefined);
});

test('comando composto com affected usa o subconjunto nos filhos', async () => {
  const dir = await project();
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  const composed = await callTool(dir, 'nano_check', { action: 'command', name: 'check', affected: true });
  assert.equal(composed.ok, true);
  assert.match(JSON.stringify(composed), /ran:tests\/a\.test\.js/);
  assert.doesNotMatch(JSON.stringify(composed), /ran:all/);
});

test('CLI: commands run test --affected tem paridade com o MCP', async () => {
  const dir = await project();
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  const out = JSON.parse(execFileSync(process.execPath, [CLI, 'commands', 'run', 'test', '--affected', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, NANO_QUIET: '1' } }));
  assert.match(out.stdout, /ran:tests\/a\.test\.js/);
  assert.equal(out.affected.mode, 'affected');
});

// --- accept --issue answers every gap in one call ---

const WORKFLOW = { sequence: ['Planning', 'Doing', 'Review', 'Done'], requiredLabels: [], doingStates: ['doing'], doneStates: ['done', 'closed'], branchPattern: '^(feat|fix)/' };
const TALLY = `node -e "require('fs').appendFileSync('tally.txt', 'x')"`;

async function board(issue) {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-accept-once-'));
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'project:\n  name: test\n');
  await writeFile(path.join(root, '.nano', 'commands.yml'), `commands:\n  acceptance_count:\n    command: ${TALLY}\n    safe: true\n`);
  const input = { schemaVersion: '1.0', provider: 'local', requirements: [], milestones: [], workflow: WORKFLOW, issues: [issue] };
  await writeFile(path.join(root, '.nano', 'trace-input.json'), JSON.stringify(input, null, 2));
  return root;
}

const criteria = (checked) => ['CA-1', 'CA-2'].map((id) => ({ id, text: id, checked, testCommandRef: 'acceptance_count' }));
const openIssue = (overrides = {}) => ({ id: 'I1', title: 'Login', state: 'open', column: 'Planning', labels: [], assignees: [], changeRequests: [], columnHistory: ['Planning'], acceptanceCriteria: criteria(false), ...overrides });
const ran = (root) => access(path.join(root, 'tally.txt')).then(() => true, () => false);

test('accept --issue antecipa na primeira chamada o que falta: critérios e quadro, como aviso', async () => {
  const root = await board(openIssue());
  const report = await accept(root, { issue: 'I1' });
  assert.equal(report.status, 'passed', 'aviso não reprova: o fluxo que só segue next continua (spec 005, CA-05)');
  const pending = report.gaps.find((item) => item.kind === 'criteria-pending');
  assert.equal(pending.severity, 'medium');
  assert.deepEqual(pending.evidence.criterionIds, ['CA-1', 'CA-2']);
  const onStart = report.gaps.find((item) => item.kind === 'board-on-start');
  assert.deepEqual(onStart.evidence.needs, ['coluna em andamento', 'responsável atribuído']);
});

test('accept --issue com início registrado e quadro incompleto reprova com tudo de uma vez, sem rodar a suíte', async () => {
  const root = await board(openIssue({ changeRequests: [{ id: 'CR-1', sourceBranch: 'feat/login', state: 'open' }], acceptanceCriteria: criteria(true) }));
  const report = await accept(root, { issue: 'I1' });
  assert.equal(report.status, 'failed');
  const kinds = report.gaps.map((item) => item.kind).sort();
  assert.deepEqual(kinds, ['started-not-in-doing', 'started-without-assignee']);
  assert.equal(await ran(root), false, 'com gap que reprova, o aceite não gasta execução dos critérios');
});

test('accept --issue com tudo corrigido passa e roda o comando dos critérios uma vez', async () => {
  const root = await board(openIssue({ column: 'Doing', assignees: ['dev'], columnHistory: ['Planning', 'Doing'], acceptanceCriteria: criteria(true) }));
  const report = await accept(root, { issue: 'I1' });
  assert.equal(report.status, 'passed', JSON.stringify(report.gaps));
  assert.deepEqual(report.gaps, [], 'nada a antecipar quando o quadro e os critérios estão em dia');
  assert.equal(report.summary.verifiedCriteria, 2);
  assert.equal(await readFile(path.join(root, 'tally.txt'), 'utf8'), 'x');
});

test('accept sem --issue não muda: nenhum aviso antecipado', async () => {
  const root = await board(openIssue());
  const report = await accept(root);
  assert.deepEqual(report.gaps, []);
  assert.equal(report.status, 'passed');
});

test('faixa trivial não recebe aviso de critério nem de quadro no accept --issue', async () => {
  const root = await board(openIssue({ tier: 'trivial', labels: ['tier:trivial'] }));
  const report = await accept(root, { issue: 'I1', tamper: false });
  const kinds = report.gaps.map((item) => item.kind);
  assert.equal(kinds.includes('criteria-pending'), false, JSON.stringify(kinds));
  assert.equal(kinds.includes('board-on-start'), false, JSON.stringify(kinds));
});

test('nano_check { action: "command" } corta a saída nas últimas linhas, com a contagem do resto', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-command-tail-'));
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano', 'project.yml'), 'project:\n  name: tail\n');
  await writeFile(path.join(root, '.nano', 'commands.yml'), `commands:\n  verbose:\n    command: node -e "for (let i = 0; i < 500; i += 1) console.log('linha ' + i)"\n    safe: true\n`);
  const result = await callTool(root, 'nano_check', { action: 'command', name: 'verbose' });
  assert.equal(result.ok, true);
  const lines = result.stdout.trim().split('\n');
  assert.ok(lines.length <= 40, `${lines.length} linhas`);
  assert.equal(lines.at(-1), 'linha 499', 'o fim, onde fica o diagnóstico, é mantido');
  assert.equal(result.omittedLines.stdout, 460);
});
