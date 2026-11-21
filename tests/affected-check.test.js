import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck } from '../src/core/checks.js';
import { generateReceipt } from '../src/core/receipt.js';
import { verificationProof } from '../src/core/verification.js';
import { start } from '../src/core/start.js';
import { codeTestMap } from '../src/core/graph-query.js';
import { callTool } from '../src/core/mcp-tools.js';
import { initProject } from '../src/core/init.js';

delete process.env.NANO_SLOT_HELD;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function git(dir, ...args) {
  return execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
}

// The test command prints which files it ran, so the check result shows what
// the affected run really executed.
const CATALOG = `commands:
  test:
    command: node run-tests.mjs
    affected_command: node run-tests.mjs {tests}
    safe: true
    heavy: true
  check:
    parallel: true
    composed_of:
      - test
  coverage:
    command: node run-tests.mjs
    safe: true
    heavy: true
`;

const SOURCES = {
  '.gitignore': '.nano/cache/\n.nano/receipts/\n.slots/\n',
  'run-tests.mjs': "const files = process.argv.slice(2);\nconsole.log(files.length ? `ran:${files.join(',')}` : 'ran:all');\n",
  'src/a.js': "import { b } from './b.js';\nexport const a = () => b();\n",
  'src/b.js': 'export const b = () => 1;\n',
  'src/c.js': 'export const c = () => 3;\n',
  'tests/a.test.js': "import { a } from '../src/a.js';\n",
  'tests/c.test.js': "import { c } from '../src/c.js';\n"
};

// `init: true` builds a full contract so the whole check can go green (the
// verification proof needs a green receipt).
async function project(extraCatalog = CATALOG, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-affected-'));
  const resources = `resources:\n  slots_dir: ${path.join(dir, '.slots').replace(/\\/g, '/')}\n`;
  if (options.init) await initProject(dir, { yes: true });
  const projectYml = options.init ? `${await readFile(path.join(dir, '.nano/project.yml'), 'utf8')}${resources}` : `project:\n  name: afetados\n${resources}`;
  for (const [rel, content] of Object.entries({ ...SOURCES, '.nano/project.yml': projectYml, '.nano/commands.yml': extraCatalog })) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), content);
  }
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

const commandOutput = (check) => JSON.stringify(check.checks.find((item) => item.name === 'commands:check')?.result ?? {});

test('CA-15: check --affected roda só os testes alcançados e registra affected no resultado', async () => {
  const dir = await project();
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  const check = await runCheck(dir, { affected: true });
  assert.deepEqual(check.affected, { mode: 'affected', tests: ['tests/a.test.js'], fallbackReason: null });
  assert.match(commandOutput(check), /ran:tests\/a\.test\.js/);
  const full = await runCheck(dir, {});
  assert.equal(full.affected, undefined);
  assert.match(commandOutput(full), /ran:all/);
});

test('CA-16: check --affected com mudança em commands.yml roda a suíte completa com fallbackReason', async () => {
  const dir = await project();
  await writeFile(path.join(dir, '.nano/commands.yml'), `${CATALOG}  extra:\n    command: node -v\n    safe: true\n`);
  const check = await runCheck(dir, { affected: true });
  assert.equal(check.affected.mode, 'full');
  assert.match(check.affected.fallbackReason, /commands\.yml/);
  assert.match(commandOutput(check), /ran:all/);
});

test('check --affected sem affected_command no catálogo cai para a suíte completa', async () => {
  const dir = await project(CATALOG.replace('    affected_command: node run-tests.mjs {tests}\n', ''));
  await writeFile(path.join(dir, 'src/c.js'), 'export const c = () => 4;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'muda c');
  const check = await runCheck(dir, { affected: true, base: 'HEAD~1' });
  assert.equal(check.affected.mode, 'full');
  assert.match(check.affected.fallbackReason, /affected_command/);
});

test('check --affected sem teste alcançado não roda a suíte e diz isso', async () => {
  const dir = await project();
  await writeFile(path.join(dir, 'src/solta.js'), 'export const solta = 1;\n');
  const check = await runCheck(dir, { affected: true });
  assert.deepEqual(check.affected.tests, []);
  assert.match(commandOutput(check), /nenhum teste alcança o diff/);
});

test('CA-17: receipt só com --affected não é prova de verificação; o completo é', async () => {
  const dir = await project(CATALOG, { init: true });
  await writeFile(path.join(dir, 'src/b.js'), 'export const b = () => 2;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'muda b');
  const affected = await generateReceipt(dir, { affected: true, base: 'HEAD~1' });
  assert.equal(affected.summary.affected.mode, 'affected');
  const refused = await verificationProof(dir);
  assert.equal(refused.proven, false);
  assert.match(refused.reason, /só rodou testes afetados; rode o check completo/);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const full = await generateReceipt(dir, {});
  assert.equal(full.summary.affected, undefined);
  assert.equal((await verificationProof(dir)).proven, true);
});

test('CA-17: receipt com affected.mode full (fallback) também é prova', async () => {
  const dir = await project(CATALOG, { init: true });
  await writeFile(path.join(dir, 'package.json'), '{}\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'pkg');
  const receipt = await generateReceipt(dir, { affected: true, base: 'HEAD~1' });
  assert.equal(receipt.summary.affected.mode, 'full');
  assert.equal((await verificationProof(dir)).proven, true);
});

test('CA-35: nano_start de issue que toca src/core/runner.js lista tests/runtime.test.js em tests', async () => {
  const input = {
    schemaVersion: '1.0', requirements: [{ id: 'REQ-1', text: 'r' }], milestones: [{ id: 'M1', title: 'm', issueIds: ['ISSUE-1'] }],
    issues: [{ id: 'ISSUE-1', title: 'Ajustar `src/core/runner.js`', state: 'open', column: 'Todo', milestone: 'M1', requirementIds: ['REQ-1'], labels: ['feat'], files: ['src/core/runner.js'], acceptanceCriteria: [{ id: 'AC-1', text: 'ok' }] }]
  };
  const report = await start(ROOT, { issueId: 'ISSUE-1', input, write: false });
  assert.ok(report.tests.includes('tests/runtime.test.js'), JSON.stringify(report.tests));
  assert.ok(report.tests.length <= 20);
  assert.match(report.protocol, /Estes testes cobrem o que você vai mexer/);
});

test('mapa código→teste: arquivos citados no título valem; sem arquivo no grafo vem o motivo', async () => {
  const map = await codeTestMap(ROOT, ['src/core/slots.js']);
  assert.ok(map.tests.includes('tests/slots.test.js'));
  const none = await codeTestMap(ROOT, ['docs/nao-existe.md']);
  assert.equal(none.tests, undefined);
  assert.match(none.testsReason, /nenhum arquivo da issue/);
});

test('nano_overview { graph } e nano_run_check { affected } expõem grafo e afetados via MCP', async () => {
  const result = await callTool(ROOT, 'nano_overview', { graph: { query: 'deps', target: 'src/core/runner.js' } });
  assert.ok(result.graph.files.includes('src/core/commands.js'));
  const dir = await project();
  const check = await callTool(dir, 'nano_run_check', { affected: true });
  assert.equal(check.affected.mode, 'affected');
});

test('CA-18: receipt com decisions renderiza agent-decisions.md; sem decisions diz que nenhuma foi registrada', async () => {
  const dir = await project();
  const decisions = [{ what: 'usar semáforo', why: 'máquina com pouca RAM', files: ['src/a.js'] }];
  const withDecisions = await generateReceipt(dir, { skipProjectCommands: true, decisions });
  assert.deepEqual(withDecisions.summary.decisions, decisions);
  assert.match(await readFile(path.join(withDecisions.dir, 'agent-decisions.md'), 'utf8'), /usar semáforo[\s\S]*Por quê: máquina com pouca RAM[\s\S]*`src\/a\.js`/);
  const without = await generateReceipt(dir, { skipProjectCommands: true });
  assert.equal(without.summary.decisions, undefined);
  assert.match(await readFile(path.join(without.dir, 'agent-decisions.md'), 'utf8'), /Nenhuma decisão foi registrada/);
});
