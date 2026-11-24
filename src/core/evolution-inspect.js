import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText } from './fs.js';
import { matrixCandidate } from './evolution-stats.js';

// Self-inspection of the evolution cycle (spec 007, RF-C1-4, RF-C1-5): what
// the harness has but never measured. Each kind is ONE grouped gap with its
// items — never one gap per item. Plus the regressions the eval measured.

export const SELF_KINDS = ['gate-never-exercised', 'command-never-run', 'spec-without-receipt', 'lever-unmeasured'];
const MIN_GATE_RUNS = 10;
const DAY_MS = 86400000;
const SIZE_GATE = /^(file|function):/;

const TITLES = {
  'gate-never-exercised': 'Gates que nunca reprovaram',
  'command-never-run': 'Comandos do catálogo nunca executados',
  'spec-without-receipt': 'Specs sem receipt',
  'lever-unmeasured': 'Alavancas sem medição'
};

function gateCounts(receipts) {
  const counts = new Map();
  for (const check of receipts.flatMap((receipt) => receipt.checks ?? [])) {
    if (SIZE_GATE.test(String(check.name))) continue;
    const entry = counts.get(check.name) ?? { runs: 0, failed: 0 };
    counts.set(check.name, { runs: entry.runs + 1, failed: entry.failed + (check.status === 'failed' ? 1 : 0) });
  }
  return counts;
}

export function gatesNeverExercised(receipts) {
  return [...gateCounts(receipts)].filter(([, entry]) => entry.runs >= MIN_GATE_RUNS && entry.failed === 0).map(([name]) => name).sort();
}

export function commandsNeverRun(commands, runs, receipts) {
  const ran = new Set([...runs.map((run) => run.command), ...receipts.flatMap((receipt) => (receipt.commands ?? []).map((item) => item.name))]);
  const used = (name) => ran.has(name) || (commands[name]?.composed_of ?? []).some((leaf) => ran.has(leaf));
  return Object.keys(commands).filter((name) => !used(name)).sort();
}

async function workItemSpecs(root) {
  const dir = path.join(root, '.nano', 'work-items');
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => name.endsWith('.md'));
  return Promise.all(names.map(async (name) => ({ id: name.match(/^(WI-\d+)/)?.[1] ?? name, spec: (await readText(path.join(dir, name))).match(/^Spec:\s*(\S+)/m)?.[1] ?? null })));
}

export async function specsWithoutReceipt(root, specs, receipts) {
  const issues = receipts.map((receipt) => String(receipt.issue ?? '').toLowerCase()).filter(Boolean);
  const items = await workItemSpecs(root);
  const covered = (spec) => {
    const [number] = spec.split('-');
    const linked = items.filter((item) => item.spec === spec).map((item) => item.id.toLowerCase());
    return issues.some((issue) => issue.includes(spec.toLowerCase()) || issue.includes(`spec-${number}`) || linked.includes(issue));
  };
  return specs.filter((spec) => !covered(spec));
}

function unverified(variants, now, windowDays) {
  const final = new Set(variants.filter((line) => line.event === 'verdict').map((line) => line.id));
  return variants.filter((line) => line.event === 'proposed' && !final.has(line.id) && (now - Date.parse(line.at)) / DAY_MS > windowDays).map((line) => `proposta ${line.id} sem veredito`);
}

export function leversUnmeasured(signals, variants, ctx) {
  const levers = [];
  if (!signals.project?.usage?.adapter) levers.push('usage.adapter ausente: custo faturado sem medição');
  if (!signals.evalState.matrix) levers.push(`eval sem resultado: ${signals.evalState.error}`);
  return [...levers, ...unverified(variants, ctx.now, ctx.config.window_days)];
}

/** Current items of each self-inspection kind. */
export async function selfInspection(root, signals, variants, ctx) {
  return {
    'gate-never-exercised': gatesNeverExercised(signals.receipts),
    'command-never-run': commandsNeverRun(signals.commands, signals.runs, signals.receipts),
    'spec-without-receipt': await specsWithoutReceipt(root, signals.specs, signals.receipts),
    'lever-unmeasured': leversUnmeasured(signals, variants, ctx)
  };
}

/** One grouped gap per non-empty kind. */
export function selfGaps(found, windowDays) {
  return SELF_KINDS.filter((kind) => found[kind].length).map((kind) => ({
    key: `self:${kind}`, kind, title: `${TITLES[kind]} (${found[kind].length})`, files: [], reproduced: true,
    rank: { frequency: found[kind].length, cost: 1, trend: 1, score: found[kind].length },
    evidence: { kind, count: found[kind].length, items: found[kind].slice(0, 20), sources: ['self-inspection'] },
    prediction: { metric: kind, direction: 'down', delta: 0.5, window: windowDays }
  }));
}

// --- Eval regressions (RF-C1-5) ---------------------------------------------

function regressionGap(metric, losses, matrix, candidate, windowDays) {
  const worst = losses.map((item) => Math.abs(item.delta?.rel ?? 0)).filter(Number.isFinite).sort((a, b) => b - a)[0] ?? 0.1;
  const lowerIsBetter = (losses[0].delta?.abs ?? 0) > 0;
  const tasks = losses.map((item) => item.task).sort();
  return {
    key: `eval:${metric}`, kind: 'eval-regression', title: `Eval: perda em ${metric} (${candidate} × ${matrix.baseline})`, files: [], reproduced: true,
    rank: { frequency: losses.length, cost: 1, trend: 1, score: losses.length },
    evidence: { kind: 'eval-regression', count: losses.length, tasks, candidate, baseline: matrix.baseline, sources: ['matrix.json'] },
    prediction: { metric, direction: lowerIsBetter ? 'down' : 'up', delta: Math.round(Math.min(worst, 1) * 100) / 100, window: windowDays, task: tasks.includes('Total') ? 'Total' : tasks[0], candidate }
  };
}

export function evalGaps(matrix, windowDays) {
  const candidate = matrixCandidate(matrix);
  if (!matrix || !candidate) return [];
  const byMetric = new Map();
  for (const item of (matrix.comparisons ?? []).filter((entry) => entry.candidate === candidate && entry.verdict === 'perda')) byMetric.set(item.metric, [...(byMetric.get(item.metric) ?? []), item]);
  return [...byMetric].sort(([a], [b]) => (a < b ? -1 : 1)).map(([metric, losses]) => regressionGap(metric, losses, matrix, candidate, windowDays));
}
