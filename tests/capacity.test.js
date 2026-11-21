import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sampleCpu, agentProcesses, parseProcessList, capacity, memPerHeavy } from '../src/core/capacity.js';
import { recommend, providerSessions, supervisedCap, localModelAdvice, slotTotal } from '../src/core/capacity-formula.js';
import { runStats, percentile, recordRun, readRuns } from '../src/core/runs.js';
import { renderCapacity, inspectForCli } from '../src/core/inspect.js';
import { instantCpuBusy, busyBetween } from '../src/core/cpu-reading.js';
import { callTool } from '../src/core/mcp-tools.js';

delete process.env.NANO_SLOT_HELD;

async function project(projectYml = '', commandsYml = 'commands: {}\n') {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-capacity-'));
  await mkdir(path.join(dir, '.nano'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'project.yml'), `project:\n  name: cap\n${projectYml}`);
  await writeFile(path.join(dir, '.nano', 'commands.yml'), commandsYml);
  return dir;
}

const fixedCpu = { busyPct: 10, sampleMs: 0 };

test('CA-01: capacity amostra CPU ocupada > 0 sob carga sintética (sem depender de loadavg)', async () => {
  const burner = spawn(process.execPath, ['-e', 'const end = Date.now() + 2500; while (Date.now() < end) {}']);
  try {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const cpu = await sampleCpu(500);
    assert.ok(cpu.busyPct > 0, `esperava CPU ocupada > 0, veio ${cpu.busyPct}`);
    assert.equal(cpu.sampleMs, 500);
  } finally {
    burner.kill();
  }
});

test('CA-01: amostra calcula ocupação pelos tempos de os.cpus em dois instantes', async () => {
  const readings = [
    [{ times: { user: 100, nice: 0, sys: 0, idle: 100, irq: 0 } }],
    [{ times: { user: 175, nice: 0, sys: 0, idle: 125, irq: 0 } }]
  ];
  const cpu = await sampleCpu(1, () => readings.shift());
  assert.equal(cpu.busyPct, 75);
});

test('CA-02: memória abaixo da reserva → todas as recomendações = 1', () => {
  const advice = recommend({ totalMb: 16000, freeMb: 2000, cores: 8, busyPct: 0 });
  assert.equal(advice.reserveMb, 3200);
  assert.equal(advice.usableMb, 0);
  assert.equal(advice.recommend.maxSessions.value, 1);
  assert.equal(advice.recommend.maxSubagents.value, 1);
  assert.equal(advice.recommend.maxHeavyCommands.value, 1);
});

test('CA-02: fórmula do contrato com entradas fixas (CPU e memória)', () => {
  const advice = recommend({ totalMb: 16000, freeMb: 8000, cores: 8, busyPct: 25, memPerHeavyMb: 600, avgSessionMb: 1000 });
  // usable 4800; cpuFree (0.75 - 0.25) * 8 = 4 → 2 heavy; memory 4800/600 = 8.
  assert.equal(advice.recommend.maxHeavyCommands.value, 2);
  assert.match(advice.recommend.maxHeavyCommands.why, /CPU/);
  assert.equal(advice.recommend.maxSessions.value, 4);
  assert.equal(advice.recommend.maxSubagents.value, 8);
  const tight = recommend({ totalMb: 16000, freeMb: 4400, cores: 16, busyPct: 0, memPerHeavyMb: 600 });
  assert.equal(tight.recommend.maxHeavyCommands.value, 2);
  assert.match(tight.recommend.maxHeavyCommands.why, /memória/);
});

test('CA-31: máquina com muita memória não passa do teto humano e o why diz isso', () => {
  const advice = recommend({ totalMb: 128000, freeMb: 100000, cores: 32, busyPct: 0 });
  assert.equal(advice.recommend.maxSessions.value, 4);
  assert.equal(advice.recommend.maxSessions.cap, 'humano');
  assert.match(advice.recommend.maxSessions.why, /teto humano/);
  assert.equal(supervisedCap({ supervised_sessions_cap: 3 }), 3);
  assert.equal(supervisedCap({ supervised_sessions_cap: 10 }), 4);
  assert.equal(supervisedCap({ supervised_sessions_cap: 1 }), 3);
});

test('CA-32: provider_limits abaixo da capacidade local manda nas recomendações', () => {
  const config = { provider_limits: { requests_per_minute: 20 } };
  const advice = recommend({ totalMb: 64000, freeMb: 50000, cores: 16, busyPct: 0, config });
  assert.equal(advice.recommend.maxSessions.value, 2);
  assert.equal(advice.recommend.maxSessions.cap, 'provedor');
  assert.equal(advice.recommend.maxSubagents.value, 2);
  assert.match(advice.recommend.maxSubagents.why, /provedor/);
  assert.equal(providerSessions({ tokens_per_minute: 120000, session_tokens_per_minute: 40000 }), 3);
  assert.equal(providerSessions({}), null);
});

test('CA-32: sem provider_limits o why avisa que o provedor não foi considerado', () => {
  const advice = recommend({ totalMb: 64000, freeMb: 50000, cores: 16, busyPct: 0 });
  assert.match(advice.recommend.maxSessions.why, /provedor não considerado/);
  assert.match(advice.recommend.maxSubagents.why, /provedor não considerado/);
});

test('CA-33: local_model sugere OLLAMA_NUM_PARALLEL pela memória livre, mínimo 1', () => {
  const roomy = recommend({ totalMb: 32000, freeMb: 16000, cores: 8, busyPct: 0, config: { local_model: { memory_mb: 4000, kv_mb_per_slot: 500, context_tokens: 8192 } } });
  // usable 16000 - 6400 = 9600; (9600 - 4000) / 500 = 11.
  assert.deepEqual([roomy.localModel.env, roomy.localModel.value], ['OLLAMA_NUM_PARALLEL', 11]);
  const tight = localModelAdvice({ memory_mb: 4000, kv_mb_per_slot: 500 }, 4200);
  assert.equal(tight.value, 1);
  assert.equal(localModelAdvice({ memory_mb: 4000, kv_mb_per_slot: 500 }, 1000).value, 1);
  assert.match(localModelAdvice({ memory_mb: 1000 }, 3000).why, /KV estimado/);
  // 8192 tokens × 0,125 MB = 1024 MB por slot: (9000 - 1000) / 1024 = 7.
  assert.equal(localModelAdvice({ memory_mb: 1000, context_tokens: 8192 }, 9000).value, 7);
  assert.equal(localModelAdvice(null, 9000), null);
  assert.equal(recommend({ totalMb: 32000, freeMb: 16000, cores: 8, busyPct: 0 }).localModel, null);
});

test('CA-08: processos de agente só contam quando declarados; sem declaração agents null com motivo', async () => {
  const none = await agentProcesses(undefined, async () => { throw new Error('não deveria listar'); });
  assert.equal(none.agents, null);
  assert.match(none.reason, /agent_processes/);
  const rows = [{ name: 'agent-host', memMb: 200 }, { name: 'agent-host', memMb: 240 }, { name: 'other', memMb: 999 }];
  const some = await agentProcesses(['Agent-Host.exe'], async () => rows);
  assert.deepEqual(some.agents, { processes: 2, memoryMb: 440, avgMb: 220 });
  const failing = await agentProcesses(['x'], async () => { throw Object.assign(new Error('boom'), { code: 'ENOENT' }); });
  assert.match(failing.reason, /ENOENT/);
});

test('parseProcessList lê tasklist (Windows, separador de milhar) e ps (Unix)', () => {
  const windows = parseProcessList('"Agent-Host.exe","1234","Console","1","45.056 K"\r\n"x.exe","2","Services","0","1,024 K"', 'win32');
  assert.deepEqual(windows, [{ name: 'agent-host', memMb: 44 }, { name: 'x', memMb: 1 }]);
  const unix = parseProcessList(' 20480 /usr/bin/agent-host\n  1024 bash\nlixo', 'linux');
  assert.deepEqual(unix, [{ name: 'agent-host', memMb: 20 }, { name: 'bash', memMb: 1 }]);
});

test('runs.jsonl: estatística p50/p95 e pico de memória por comando', async () => {
  assert.equal(percentile([], 0.5), 0);
  const stats = runStats([
    { command: 'test', ms: 1000, peakMb: 100 }, { command: 'test', ms: 3000, peakMb: 300 },
    { command: 'test', ms: 2000, peakMb: 200 }, { command: 'lint', ms: 500 }, { bad: true }
  ]);
  assert.deepEqual(stats.test, { runs: 3, p50s: 2, p95s: 3, memMb: 300 });
  assert.equal(stats.lint.memMb, 0);
  assert.deepEqual(Object.keys(stats), ['lint', 'test']);
});

test('capacity: integra histórico, vagas e catálogo com máquina fixa', async () => {
  const dir = await project(`resources:\n  slots_dir: ${path.join(tmpdir(), 'nano-cap-slots-unused').replace(/\\/g, '/')}\n`, 'commands:\n  test:\n    command: node -v\n    heavy: true\n');
  await recordRun(dir, { command: 'test', ms: 4000, peakMb: 900 });
  assert.equal((await readRuns(dir)).length, 1);
  const report = await capacity(dir, { machine: { cpu: fixedCpu, totalMb: 16000, freeMb: 9000, cores: 8, agents: { agents: null, reason: 'x' } } });
  assert.deepEqual(report.commands.test, { runs: 1, p50s: 4, p95s: 4, memMb: 900, heavy: true });
  assert.equal(report.memory.reserveMb, 3200);
  assert.equal(report.agents, null);
  assert.equal(report.slots.busy, 0);
  assert.equal(report.recommend.maxHeavyCommands.value, 2);
  assert.match(renderCapacity(report), /Capacidade[\s\S]*maxHeavyCommands: 2/);
});

test('memPerHeavy usa o pior comando pesado medido ou o default', () => {
  assert.equal(memPerHeavy({ a: { heavy: true, memMb: 700 }, b: { heavy: true, memMb: 900 }, c: { heavy: false, memMb: 5000 } }, {}), 900);
  assert.equal(memPerHeavy({}, {}), 600);
  assert.equal(memPerHeavy({}, { mem_per_heavy_mb: 123 }), 123);
});

test('slotTotal devolve a memória dos ocupantes antes de dividir', () => {
  const base = { totalMb: 16000, freeMb: 4400, cores: 8, memPerHeavyMb: 600 };
  assert.equal(slotTotal(base), 2);
  assert.equal(slotTotal({ ...base, busyWeight: 2 }), 3);
  assert.equal(slotTotal({ ...base, config: { max_heavy_commands: 5 } }), 5);
  assert.equal(slotTotal({ ...base, freeMb: 100 }), 1);
  // 8 cores, 75% usable = 6; 50% busy = 4 cores taken → (6 - 4) / 2 = 1.
  assert.equal(slotTotal({ ...base, freeMb: 9000, busyPct: 50 }), 1);
  // One holder (2 cores) is part of that load and is given back: (6 - 2) / 2 = 2.
  assert.equal(slotTotal({ ...base, freeMb: 9000, busyPct: 50, busyWeight: 1 }), 2);
});

test('inspect --resources: paridade CLI (bloco humano / --json) e MCP (resources: true)', async () => {
  const dir = await project();
  const mcp = await callTool(dir, 'nano_inspect_project', { resources: true });
  assert.ok(mcp.resources.recommend.maxSessions.value >= 1);
  assert.equal(typeof mcp.resources.cpu.busyPct, 'number');
  const plain = await callTool(dir, 'nano_inspect_project', {});
  assert.equal(plain.resources, undefined);
  assert.match(await inspectForCli(dir, { resources: true }), /^Capacidade/);
  assert.ok((await inspectForCli(dir, { resources: true, json: true })).resources);
});

test('leitura instantânea de CPU usa a leitura anterior guardada, sem pausa', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-cpu-'));
  const at = (idle, user) => () => [{ times: { user, nice: 0, sys: 0, idle, irq: 0 } }];
  assert.equal(await instantCpuBusy(dir, 1000, at(100, 100)), null, 'sem leitura anterior');
  assert.equal(await instantCpuBusy(dir, 1100, at(110, 190)), null, 'leitura recente demais não conta nem substitui');
  assert.equal(await instantCpuBusy(dir, 2000, at(125, 175)), 75);
  assert.equal(await instantCpuBusy(dir, 120000, at(200, 200)), null, 'leitura antiga demais');
  assert.equal(busyBetween({ idle: 1, total: 2 }, { idle: 1, total: 2 }), null);
});
