import { detectProject } from './detect.js';
import { capacity } from './capacity.js';

// `nano_inspect_project { resources: true }` / `nanoctl inspect --resources`:
// the capacity rides on the existing inspect instead of a new tool (spec 006).

export async function inspectProject(root, options = {}) {
  const project = await detectProject(root);
  return options.resources ? { ...project, resources: await capacity(root) } : project;
}

function agentsLine(resources) {
  if (!resources.agents) return `Sessões de agente: não medidas (${resources.agentsReason})`;
  return `Sessões de agente: ${resources.agents.processes} processos, ${resources.agents.memoryMb} MB (~${resources.agents.avgMb} MB cada)`;
}

function slotsLine(slots) {
  const who = slots.holders.map((holder) => `${holder.command}@${holder.project} ${holder.sinceS} s`).join(', ');
  return `Vagas pesadas: ${slots.busy}/${slots.total} ocupadas${who ? ` (${who})` : ''}`;
}

export function renderCapacity(resources) {
  const advice = resources.recommend;
  const lines = [
    'Capacidade',
    `  Núcleos: ${resources.cores} (paralelismo ${resources.parallelism}) · CPU ocupada: ${resources.cpu.busyPct}%`,
    `  Memória: ${resources.memory.freeMb} MB livres de ${resources.memory.totalMb} MB (reserva ${resources.memory.reserveMb} MB)`,
    `  ${agentsLine(resources)}`,
    `  ${slotsLine(resources.slots)}`,
    `  maxSessions: ${advice.maxSessions.value} — ${advice.maxSessions.why}`,
    `  maxSubagents: ${advice.maxSubagents.value} — ${advice.maxSubagents.why}`,
    `  maxHeavyCommands: ${advice.maxHeavyCommands.value} — ${advice.maxHeavyCommands.why}`
  ];
  if (resources.localModel) lines.push(`  ${resources.localModel.env}=${resources.localModel.value} — ${resources.localModel.why}`);
  return lines.join('\n');
}

// Human block for `--resources` without `--json`; the payload otherwise.
export async function inspectForCli(root, args = {}) {
  const report = await inspectProject(root, { resources: Boolean(args.resources) });
  return args.resources && !args.json ? renderCapacity(report.resources) : report;
}
