import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCommand } from '../src/core/runner.js';
import { runCheck } from '../src/core/checks.js';

// spec 004: fast, non-duplicated check by default.

const TALLY = (file) => `node -e "require('fs').appendFileSync('${file}', 'x')"`;

async function projectWith(commandsYml, qualityYml) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-fast-'));
  await mkdir(path.join(dir, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'commands.yml'), commandsYml);
  if (qualityYml) await writeFile(path.join(dir, '.nano', 'policies', 'quality.yml'), qualityYml);
  return dir;
}

const tally = (dir, file = 'tally.txt') => readFile(path.join(dir, file), 'utf8').catch(() => '');

// --- memo: a command runs at most once per invocation ------------------------

const MEMO_CATALOG = `commands:
  count:
    command: ${TALLY('tally.txt')}
    safe: true
  twice:
    parallel: true
    composed_of:
      - count
      - count
`;

test('runCommand com memo reaproveita o resultado e marca reused', async () => {
  const dir = await projectWith(MEMO_CATALOG);
  const memo = new Map();
  const first = await runCommand(dir, 'count', { memo });
  const second = await runCommand(dir, 'count', { memo });
  assert.equal(first.ok, true);
  assert.equal(first.reused, undefined);
  assert.equal(second.reused, true);
  assert.equal(await tally(dir), 'x');
});

test('runCommand sem memo executa toda vez (comportamento de sempre)', async () => {
  const dir = await projectWith(MEMO_CATALOG);
  await runCommand(dir, 'count');
  await runCommand(dir, 'count');
  assert.equal(await tally(dir), 'xx');
});

test('filhos paralelos com o mesmo comando dividem UMA execução', async () => {
  const dir = await projectWith(MEMO_CATALOG);
  const result = await runCommand(dir, 'twice', { memo: new Map() });
  assert.equal(result.ok, true);
  assert.equal(result.results.filter((item) => item.reused).length, 1);
  assert.equal(await tally(dir), 'x');
});

// --- aggregated failures ------------------------------------------------------

const FAIL_CATALOG = `commands:
  ok:
    command: node -e "0"
    safe: true
  bad1:
    command: node -e "process.exit(2)"
    safe: true
  bad2:
    command: node -e "process.exit(3)"
    safe: true
  chain:
    composed_of:
      - ok
      - bad2
  gate:
    parallel: true
    composed_of:
      - bad1
      - ok
      - chain
  serial:
    composed_of:
      - ok
      - bad1
      - bad2
`;

test('composto paralelo lista TODAS as falhas, com caminho do neto', async () => {
  const dir = await projectWith(FAIL_CATALOG);
  const result = await runCommand(dir, 'gate');
  assert.equal(result.ok, false);
  assert.deepEqual(result.failed, ['bad1', 'chain > bad2']);
});

test('composto serial expõe failed com a etapa que parou', async () => {
  const dir = await projectWith(FAIL_CATALOG);
  const result = await runCommand(dir, 'serial');
  assert.deepEqual(result.failed, ['bad1']);
});

test('composto verde tem failed vazio', async () => {
  const dir = await projectWith(MEMO_CATALOG);
  assert.deepEqual((await runCommand(dir, 'twice')).failed, []);
});

// --- runCheck: the coverage gate reuses the check -----------------------------

async function checkProject(commandsYml, qualityYml) {
  const dir = await projectWith(commandsYml, qualityYml);
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(dir, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(dir, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: teste\n');
  return dir;
}

const COVERAGE_CATALOG = `commands:
  coverage:
    command: ${TALLY('cov.txt')}
    safe: true
  lint:
    command: node -e "0"
    safe: true
  broken:
    command: node -e "process.exit(4)"
    safe: true
  check:
    parallel: true
    composed_of:
      - lint
      - coverage
`;

const MIN_COV_ON = 'rules:\n  min_coverage:\n    enabled: true\n    minimum: 80\n';
const gate = (report, name) => report.checks.find((item) => item.name === name);

test('runCheck: gate min_coverage reaproveita o coverage do check (1 execução)', async () => {
  const dir = await checkProject(COVERAGE_CATALOG, MIN_COV_ON);
  const report = await runCheck(dir, {});
  assert.equal(await tally(dir, 'cov.txt'), 'x');
  assert.equal(gate(report, 'quality:coverage').status, 'passed');
  assert.equal(gate(report, 'quality:coverage').reused, true);
});

test('runCheck: reuse_check_results:false restaura a re-execução', async () => {
  const dir = await checkProject(COVERAGE_CATALOG, `${MIN_COV_ON}  reuse_check_results:\n    enabled: false\n`);
  const report = await runCheck(dir, {});
  assert.equal(await tally(dir, 'cov.txt'), 'xx');
  assert.equal(gate(report, 'quality:coverage').reused, undefined);
});

test('runCheck: commands:check nomeia todas as etapas que falharam', async () => {
  const catalog = COVERAGE_CATALOG.replace('      - lint\n      - coverage\n', '      - broken\n      - lint\n');
  const dir = await checkProject(catalog, 'rules:\n  min_coverage:\n    enabled: false\n');
  const report = await runCheck(dir, {});
  assert.equal(gate(report, 'commands:check').status, 'failed');
  assert.equal(gate(report, 'commands:check').message, 'falharam: broken');
});

// --- a timeout is never transient: no re-run ----------------------------------

test('runCommand não repete comando que estourou o timeout, mesmo com saída "transitória"', async () => {
  const slow = `node -e "require('fs').appendFileSync('tries.txt', 'x'); console.log('access is denied'); setTimeout(() => {}, 5000)"`;
  const dir = await projectWith(`commands:\n  slow:\n    command: ${slow}\n    safe: true\n    timeout_seconds: 1\n`);
  const result = await runCommand(dir, 'slow');
  assert.equal(result.timedOut, true);
  assert.equal(await tally(dir, 'tries.txt'), 'x');
});

// checks.test.js covers the gates alone (runGates); this pins that the whole
// `check` (capability reports + gates) also passes on a minimal valid project
// and puts the capability entries first, as before the split.
test('runCheck completo passa num projeto mínimo válido e lista as capacidades antes dos gates', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-fast-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'name: x\n');
  await writeFile(path.join(dir, '.nano', 'neutrality.yml'), 'schema_version: 1.0\nenforce: true\nscan_paths:\n  - .nano/project.yml\n');
  await writeFile(path.join(dir, '.nano', 'observability.yml'), 'schema_version: 1.0\nrequired: false\nreason: Teste sem processo de runtime.\n');
  const result = await runCheck(dir, { skipProjectCommands: true });
  assert.equal(result.status, 'passed');
  const names = result.checks.map((check) => check.name);
  assert.deepEqual(names.slice(0, 5), ['capability:doctor', 'capability:oracle', 'capability:trace', 'capability:accept', 'capability:observability']);
  assert.ok(names.includes('nano:project') && names.includes('static:function-lines'));
  assert.ok(result.capabilities.doctor && result.capabilities.accept);
});
