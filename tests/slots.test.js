import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir, hostname } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireSlot, isOrphan, resolveSlotsDir, slotStatus } from '../src/core/slots.js';
import { runCommand } from '../src/core/runner.js';
import { queueTimeoutMessage } from '../src/core/heavy.js';
import { rankCandidates } from '../src/core/rank.js';
import { runGates } from '../src/core/gates.js';

delete process.env.NANO_SLOT_HELD;
// A separate process per session, running the core command runner directly.
const RUN_COMMAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'run-command.mjs');
const posix = (value) => value.replace(/\\/g, '/');

// Probe that records how many probes run at the same time when it starts.
const PROBE = `import { mkdirSync, writeFileSync, readdirSync, rmSync, appendFileSync } from 'node:fs';
const id = process.argv[2];
mkdirSync('running', { recursive: true });
writeFileSync('running/' + id, '');
appendFileSync('overlap.log', readdirSync('running').length + '\\n');
setTimeout(() => rmSync('running/' + id), Number(process.argv[3] ?? 400));
`;

async function heavyProject(commandsBody, resources = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-slots-'));
  const slots = path.join(dir, 'slots');
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  const extra = Object.entries({ max_heavy_commands: 1, queue_timeout_seconds: 30, ...resources }).map(([key, value]) => `  ${key}: ${value}\n`).join('');
  await writeFile(path.join(dir, '.nano', 'project.yml'), `project:\n  name: slots\nresources:\n  slots_dir: ${posix(slots)}\n${extra}`);
  await writeFile(path.join(dir, '.nano', 'commands.yml'), `commands:\n${commandsBody}`);
  await writeFile(path.join(dir, 'probe.mjs'), PROBE);
  return { dir, slots };
}

const heavy = (name, args = name, extra = '') => `  ${name}:\n    command: node probe.mjs ${args}\n    safe: true\n    heavy: true\n${extra}`;
const maxOverlap = async (dir) => Math.max(...(await readFile(path.join(dir, 'overlap.log'), 'utf8')).trim().split('\n').map(Number));

function sessionRun(dir, name) {
  const env = { ...process.env, NANO_QUIET: '1' };
  delete env.NANO_SLOT_HELD;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUN_COMMAND, name], { cwd: dir, env });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', reject);
    child.on('close', () => resolve(JSON.parse(stdout)));
  });
}

test('CA-03: duas sessões disparando test pesado com 1 vaga executam em série; a segunda espera', async () => {
  const { dir } = await heavyProject(heavy('test', 'a 700'));
  const results = await Promise.all([sessionRun(dir, 'test'), sessionRun(dir, 'test')]);
  assert.ok(results.every((result) => result.ok), JSON.stringify(results));
  assert.equal(await maxOverlap(dir), 1);
  const queued = results.map((result) => result.queuedMs).sort((a, b) => a - b);
  assert.ok(queued[1] > 300, `segunda sessão deveria esperar: ${queued}`);
  assert.ok(results.some((result) => result.slot.waited));
});

test('CA-04: vaga de PID morto e vaga com prazo vencido são recuperadas', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-orphans-'));
  const dead = spawn(process.execPath, ['-e', '0']);
  await new Promise((resolve) => dead.on('close', resolve));
  const base = { host: hostname(), command: 'test', project: 'p', weight: 1, since: Date.now() };
  await writeFile(path.join(dir, 'dead.slot'), JSON.stringify({ ...base, pid: dead.pid, expiresAt: Date.now() + 60000 }));
  await writeFile(path.join(dir, 'late.slot'), JSON.stringify({ ...base, pid: process.pid, expiresAt: Date.now() - 1 }));
  await writeFile(path.join(dir, 'broken.slot'), '{');
  const slot = await acquireSlot(dir, { command: 'test', project: 'p', total: 1, timeoutMs: 1000 });
  assert.equal(slot.granted, true);
  assert.equal(slot.waited, false);
  assert.deepEqual((await readdir(dir)).filter((name) => name.endsWith('.slot')), [`${slot.id}.slot`]);
  await slot.release();
  assert.equal((await slotStatus(dir)).busy, 0);
});

test('CA-04: vaga viva de outro host só expira pelo prazo', () => {
  assert.equal(isOrphan({ pid: 999999, host: 'outra-maquina', expiresAt: Date.now() + 1000 }), false);
  assert.equal(isOrphan({ pid: 999999, host: 'outra-maquina', expiresAt: Date.now() - 1 }), true);
  assert.equal(isOrphan(null), true);
});

test('CA-05: timeout da fila falha listando quem ocupa as vagas', async () => {
  const { dir, slots } = await heavyProject(heavy('test'), { queue_timeout_seconds: 0.3 });
  await mkdir(slots, { recursive: true });
  const holder = { pid: process.pid, host: hostname(), command: 'build', project: 'projeto-a', weight: 1, since: Date.now() - 95000, expiresAt: Date.now() + 60000 };
  await writeFile(path.join(slots, 'holder.slot'), JSON.stringify(holder));
  const result = await runCommand(dir, 'test');
  assert.equal(result.ok, false);
  assert.ok(result.queuedMs >= 300);
  assert.match(result.error, /fila de comandos pesados esgotada após 0\.3 s; vagas ocupadas por: build \(projeto-a, 9\d s\)/);
  assert.match(queueTimeoutMessage(600, []), /ninguém visível/);
});

test('CA-06: parallel com 3 filhos pesados e 2 vagas nunca roda 3 ao mesmo tempo', async () => {
  const body = `${heavy('a')}${heavy('b')}${heavy('c')}  gate:\n    parallel: true\n    composed_of:\n      - a\n      - b\n      - c\n`;
  const { dir } = await heavyProject(body, { max_heavy_commands: 2 });
  const result = await runCommand(dir, 'gate');
  assert.equal(result.ok, true);
  assert.equal(await maxOverlap(dir), 2);
  assert.ok(result.results.some((child) => child.slot.waited));
});

test('CA-07: diretório de vagas não gravável roda o comando com slot.degraded', async () => {
  const { dir } = await heavyProject(heavy('test'));
  await writeFile(path.join(dir, 'arquivo'), 'não é diretório');
  await writeFile(path.join(dir, '.nano', 'project.yml'), `project:\n  name: slots\nresources:\n  slots_dir: ${posix(path.join(dir, 'arquivo', 'slots'))}\n`);
  const result = await runCommand(dir, 'test');
  assert.equal(result.ok, true);
  assert.equal(result.slot.degraded, true);
  assert.match(result.slot.reason, /não gravável/);
});

test('CA-28: comando pesado reaproveitado pelo memo não pega vaga nem roda de novo', async () => {
  const { dir } = await heavyProject(heavy('coverage'));
  const memo = new Map();
  const first = await runCommand(dir, 'coverage', { memo });
  const second = await runCommand(dir, 'coverage', { memo });
  assert.equal(first.slot.waited, false);
  assert.equal(second.reused, true);
  const runs = (await readFile(path.join(dir, '.nano', 'cache', 'runs.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(runs.map((run) => [run.command, run.heavy, run.slotted]), [['coverage', true, true]]);
});

// Through the whole check: the composed parallel `check` runs test and
// coverage (both heavy); the min_coverage gate then reuses coverage from the
// memo, so it neither runs again nor takes a slot.
test('CA-28: check com parallel e reuso: comando pesado reaproveitado não pega vaga (vagas = execuções reais)', async () => {
  const body = `${heavy('test', 't 50')}${heavy('coverage', 'c 50')}  check:\n    parallel: true\n    composed_of:\n      - test\n      - coverage\n`;
  const { dir } = await heavyProject(body);
  await mkdir(path.join(dir, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'policies', 'quality.yml'), 'schema_version: 1.0\nrules:\n  min_coverage:\n    enabled: true\n    minimum: 80\n');
  const result = await runGates(dir, {});
  const gate = result.checks.find((item) => item.name === 'quality:coverage');
  assert.equal(gate.reused, true);
  assert.equal(result.checks.find((item) => item.name === 'commands:check').status, 'passed');
  const runs = (await readFile(path.join(dir, '.nano', 'cache', 'runs.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(runs.map((run) => run.command).sort(), ['coverage', 'test']);
  assert.equal(runs.filter((run) => run.slotted).length, runs.length);
});

test('CA-29: rank com 3 candidatos e 1 vaga executa os comandos pesados em série', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nano-rank-slots-'));
  const slots = posix(path.join(root, 'slots'));
  for (const name of ['c1', 'c2', 'c3']) {
    await mkdir(path.join(root, name, '.nano'), { recursive: true });
    await writeFile(path.join(root, name, '.nano', 'project.yml'), `project:\n  name: ${name}\nresources:\n  slots_dir: ${slots}\n  max_heavy_commands: 1\n`);
    await writeFile(path.join(root, name, '.nano', 'commands.yml'), `commands:\n  check:\n    command: node ../probe.mjs ${name} 200\n    safe: true\n    heavy: true\n`);
  }
  await writeFile(path.join(root, 'probe.mjs'), PROBE.replaceAll("'running'", "'../running'").replaceAll("'running/'", "'../running/'").replace("'overlap.log'", "'../overlap.log'"));
  const ranked = await rankCandidates(root, { candidates: ['c1', 'c2', 'c3'], skipProjectCommands: false }, runGates);
  assert.equal(ranked.ranked.length, 3);
  assert.equal(await maxOverlap(root), 1);
});

test('filho de quem já tem vaga herda NANO_SLOT_HELD e não entra na fila de novo', async () => {
  const { dir } = await heavyProject(heavy('test'));
  process.env.NANO_SLOT_HELD = 'pai';
  try {
    const result = await runCommand(dir, 'test');
    assert.equal(result.ok, true);
    assert.deepEqual(result.slot, { inherited: true });
  } finally {
    delete process.env.NANO_SLOT_HELD;
  }
});

test('resolveSlotsDir expande ~ para o home do usuário e usa ~/.nano/slots por padrão', () => {
  assert.match(posix(resolveSlotsDir()), /\.nano\/slots$/);
  assert.equal(path.isAbsolute(resolveSlotsDir('~/x')), true);
  assert.equal(resolveSlotsDir('/tmp/slots'), path.resolve('/tmp/slots'));
});

test('peso acima do total ainda roda sozinho; peso que não cabe espera', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-weight-'));
  const big = await acquireSlot(dir, { command: 'e2e', project: 'p', weight: 3, total: 2, timeoutMs: 500 });
  assert.equal(big.granted, true);
  const waiting = [];
  const small = await acquireSlot(dir, { command: 'test', project: 'p', total: 2, timeoutMs: 250, onWait: (info) => waiting.push(info) });
  assert.equal(small.granted, false);
  assert.ok(waiting.length > 0);
  assert.equal(small.holders[0].weight, 3);
  await big.release();
});
