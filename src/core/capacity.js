import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { readProject } from './config.js';
import { listCommands } from './commands.js';
import { readRuns, runStats } from './runs.js';
import { resolveSlotsDir, slotStatus } from './slots.js';
import { recommend, slotTotal, DEFAULTS } from './capacity-formula.js';

// Machine capacity (spec 006, front 1). Advice for the agent: how many
// sessions, subagents and heavy commands fit right now. The semaphore
// (slots.js) is the guarantee; this is the recommendation.
//
// CPU is SAMPLED from two `os.cpus()` readings because `os.loadavg()` returns
// [0, 0, 0] on Windows. Agent processes are counted only by the names the
// project declares (`resources.agent_processes`): no host name lives in the core.

const MB = 1024 * 1024;
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function cpuTimes(cpus) {
  return cpus.reduce((acc, cpu) => {
    const times = Object.values(cpu.times).reduce((sum, value) => sum + value, 0);
    return { idle: acc.idle + cpu.times.idle, total: acc.total + times };
  }, { idle: 0, total: 0 });
}

export async function sampleCpu(sampleMs = 500, read = os.cpus) {
  const first = cpuTimes(read());
  await pause(sampleMs);
  const second = cpuTimes(read());
  const total = second.total - first.total;
  const busy = total > 0 ? 100 * (1 - (second.idle - first.idle) / total) : 0;
  return { busyPct: Math.min(100, Math.max(0, Math.round(busy))), sampleMs };
}

export function resourcesConfig(project) {
  const raw = project?.resources;
  return raw && typeof raw === 'object' ? raw : {};
}

const baseName = (name) => path.basename(String(name).trim().replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');

// tasklist (Windows) prints `"name","pid","session","#","12.345 K"` with a
// locale thousands separator; ps prints `rss comm`. Both end in KB.
export function parseProcessList(text, platform = process.platform) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (platform === 'win32') {
      const cells = line.match(/"([^"]*)"/g)?.map((cell) => cell.slice(1, -1));
      if (cells?.length >= 5) rows.push({ name: baseName(cells[0]), memMb: Number(cells[4].replace(/\D/g, '')) / 1024 });
      continue;
    }
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (match) rows.push({ name: baseName(match[2]), memMb: Number(match[1]) / 1024 });
  }
  return rows;
}

function listProcesses() {
  const [file, args] = process.platform === 'win32' ? ['tasklist', ['/FO', 'CSV', '/NH']] : ['ps', ['-A', '-o', 'rss=,comm=']];
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 3000, windowsHide: true, maxBuffer: 8 * MB }, (error, stdout) => (error ? reject(error) : resolve(parseProcessList(stdout))));
  });
}

export async function agentProcesses(names, list = listProcesses) {
  if (!Array.isArray(names) || !names.length) return { agents: null, reason: 'resources.agent_processes não declarado em .nano/project.yml' };
  try {
    const wanted = new Set(names.map(baseName));
    const matches = (await list()).filter((row) => wanted.has(row.name));
    const memoryMb = Math.round(matches.reduce((sum, row) => sum + row.memMb, 0));
    return { agents: { processes: matches.length, memoryMb, avgMb: matches.length ? Math.round(memoryMb / matches.length) : 0 } };
  } catch (error) {
    return { agents: null, reason: `lista de processos indisponível: ${error.code ?? error.message}` };
  }
}

function commandCosts(stats, catalog) {
  const names = [...new Set([...Object.keys(stats), ...Object.keys(catalog).filter((name) => catalog[name]?.heavy)])].sort();
  return Object.fromEntries(names.map((name) => [name, { ...(stats[name] ?? { runs: 0 }), heavy: Boolean(catalog[name]?.heavy) }]));
}

// Memory of one heavy run: the worst measured heavy command, else the default.
export function memPerHeavy(commands, config) {
  if (typeof config.mem_per_heavy_mb === 'number') return config.mem_per_heavy_mb;
  const measured = Object.values(commands).filter((item) => item.heavy && item.memMb > 0).map((item) => item.memMb);
  return measured.length ? Math.max(...measured) : DEFAULTS.memPerHeavyMb;
}

async function measure(root, options, config) {
  const machine = options.machine ?? {};
  const [cpu, agents, runs, catalog] = await Promise.all([
    machine.cpu ?? sampleCpu(options.sampleMs ?? 500),
    machine.agents ?? agentProcesses(config.agent_processes, options.listProcesses),
    readRuns(root),
    listCommands(root).catch(() => ({}))
  ]);
  const memory = { totalMb: machine.totalMb ?? Math.round(os.totalmem() / MB), freeMb: machine.freeMb ?? Math.round(os.freemem() / MB) };
  return { cpu, agents, memory, commands: commandCosts(runStats(runs), catalog), cores: machine.cores ?? os.cpus().length };
}

export async function capacity(root, options = {}) {
  const config = resourcesConfig(await readProject(root).catch(() => null));
  const measured = await measure(root, options, config);
  const slots = await slotStatus(resolveSlotsDir(config.slots_dir));
  const memPerHeavyMb = memPerHeavy(measured.commands, config);
  const advice = recommend({ ...measured.memory, cores: measured.cores, busyPct: measured.cpu.busyPct, config, memPerHeavyMb, avgSessionMb: measured.agents.agents?.avgMb });
  // The total the semaphore really uses (no CPU sample), not the advice.
  const total = slotTotal({ ...measured.memory, cores: measured.cores, busyWeight: slots.busy, busyPct: measured.cpu.busyPct, config, memPerHeavyMb });
  return {
    platform: process.platform, cores: measured.cores, parallelism: os.availableParallelism?.() ?? measured.cores,
    memory: { ...measured.memory, reserveMb: advice.reserveMb }, cpu: measured.cpu,
    agents: measured.agents.agents, ...(measured.agents.reason ? { agentsReason: measured.agents.reason } : {}),
    commands: measured.commands, slots: { total, ...slots },
    recommend: advice.recommend, ...(advice.localModel ? { localModel: advice.localModel } : {})
  };
}
