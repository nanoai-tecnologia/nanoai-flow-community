import path from 'node:path';
import { readText, exists } from './fs.js';
import { readReceipts } from './receipt-store.js';
import { readRuns, runStats } from './runs.js';
import { readLog, signatureOf } from './failure-log.js';
import { parseFailure, failureOutput } from './ci-repair.js';
import { listCommands } from './commands.js';
import { listSpecs } from './specs.js';
import { readProject } from './config.js';

// Signals and failure clusters of the evolution cycle (spec 007, RF-C1-1..3).
// Zero-token: receipts, runs.jsonl, the B8 failure log, repository memory and,
// when the project declares it, the eval matrix.json. Failures group by
// signature; a group is a gap only once reproduced in distinct states, ranked
// by frequency x cost x trend.

const DAY_MS = 86400000;
const MAX_IDS = 5;
export const DEFAULTS = { top: 5, window_days: 14, min_occurrences: 2 };

const jsonLines = (text) => text.split('\n').filter(Boolean).flatMap((line) => {
  try { return [JSON.parse(line)]; } catch { return []; }
});
const normalize = (text) => String(text ?? '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 160);
const last = (list, n = MAX_IDS) => [...new Set(list.filter(Boolean))].slice(-n);

/** `evolution` block of project.yml merged over the defaults. */
export async function evolutionConfig(root) {
  const raw = (await readProject(root).catch(() => null))?.evolution ?? {};
  const num = (key) => (Number(raw[key]) > 0 ? Number(raw[key]) : DEFAULTS[key]);
  return {
    top: num('top'), window_days: num('window_days'), min_occurrences: num('min_occurrences'),
    eval_results: typeof raw.eval_results === 'string' ? raw.eval_results : null,
    held_out: Array.isArray(raw.held_out) ? raw.held_out.map(String) : []
  };
}

async function readJsonLines(file) {
  return (await exists(file)) ? jsonLines(await readText(file)) : [];
}

/** `{ matrix, path, error }` of the declared eval results (RF-C1-1). */
export async function readMatrix(root, evalPath) {
  if (!evalPath) return { matrix: null, path: null, error: 'evolution.eval_results não declarado' };
  const file = path.resolve(root, evalPath);
  try {
    return { matrix: JSON.parse(await readText(file)), path: evalPath, error: null };
  } catch (error) {
    return { matrix: null, path: evalPath, error: `matrix.json ilegível: ${error.code ?? error.message}` };
  }
}

export async function readSignals(root, config) {
  const [receipts, runs, failures, memory, evalState, commands, specs] = await Promise.all([
    readReceipts(root).catch(() => []), readRuns(root), readLog(root),
    readJsonLines(path.join(root, '.nano', 'memory', 'entries.jsonl')), readMatrix(root, config.eval_results),
    listCommands(root).catch(() => ({})), listSpecs(root)
  ]);
  return { receipts, runs, failures, memory, evalState, commands: commands ?? {}, specs, project: await readProject(root).catch(() => null) };
}

// --- Failure instances -------------------------------------------------------

function receiptFailure(receipt, check, root) {
  const stored = (receipt.failures ?? []).find((item) => item.name === check.name);
  const probe = { name: check.name, status: 'failed', ...(stored?.result ? { result: stored.result } : {}) };
  const sig = signatureOf(probe, root) ?? `${check.name}|${normalize(check.message)}`;
  const output = stored?.result ? failureOutput(probe) : null;
  const commands = (receipt.commands ?? []).filter((item) => item.failureClass !== 'infra').map((item) => item.name);
  return { sig, gate: check.name, issue: receipt.issue ?? null, state: receipt.stateId ?? receipt.receiptId, at: receipt.createdAt, receipt: receipt.receiptId, commands, output };
}

function receiptInstances(receipts, root) {
  return receipts.flatMap((receipt) => (receipt.checks ?? [])
    .filter((check) => check.status === 'failed' && check.failureClass !== 'infra')
    .map((check) => receiptFailure(receipt, check, root)));
}

const logInstance = (line) => ({ sig: line.sig, gate: line.gate, issue: line.issue ?? null, state: line.state ?? line.at, at: line.at, receipt: null, commands: [], output: null });

/** Every code failure once: the log and the receipt of one state count once (RF-C1-2). */
export function failureInstances(signals, root) {
  const seen = new Map();
  for (const item of [...receiptInstances(signals.receipts, root), ...signals.failures.filter((line) => line.sig).map(logInstance)]) {
    const key = `${item.issue}|${item.sig}|${item.state}`;
    if (!seen.has(key)) seen.set(key, item);
    else if (item.receipt && !seen.get(key).receipt) seen.get(key).receipt = item.receipt;
  }
  return [...seen.values()];
}

// --- Clusters and rank (RF-C1-3) ---------------------------------------------

function trend(instances, now, windowDays) {
  const age = (item) => (now - Date.parse(item.at)) / DAY_MS;
  const recent = instances.filter((item) => age(item) <= windowDays).length;
  const older = instances.filter((item) => age(item) > windowDays && age(item) <= 2 * windowDays).length;
  return Math.round(((recent + 1) / (older + 1)) * 100) / 100;
}

function costOf(commands, stats) {
  const seconds = commands.map((name) => stats[name]?.p50s ?? 0);
  return Math.max(1, ...seconds);
}

function filesOf(instances, root) {
  const found = instances.filter((item) => item.output).flatMap((item) => parseFailure(item.output, root).locations.map((loc) => loc.file));
  return [...new Set(found)].sort().slice(0, MAX_IDS);
}

function runIds(runs, commands) {
  return last(runs.filter((run) => commands.includes(run.command) && run.code !== 0).map((run) => `${run.command}@${run.at}`));
}

function memoryIds(memory, gate) {
  return memory.filter((entry) => entry.kind === 'recurring-failure' && String(entry.what ?? '').startsWith(`gate ${gate} `)).map((entry) => entry.id).sort();
}

function clusterGap(sig, instances, ctx) {
  const commands = [...new Set(instances.flatMap((item) => item.commands))].sort();
  const cost = costOf(commands, ctx.stats);
  const slope = trend(instances, ctx.now, ctx.config.window_days);
  const states = new Set(instances.map((item) => item.state)).size;
  const gate = instances[0].gate;
  const evidence = {
    kind: 'failure', count: instances.length, states, gate, signature: sig, issues: [...new Set(instances.map((item) => item.issue).filter(Boolean))].sort(),
    receipts: last(instances.map((item) => item.receipt)), runs: runIds(ctx.signals.runs, commands), memory: memoryIds(ctx.signals.memory, gate)
  };
  const score = Math.round(instances.length * cost * slope * 100) / 100;
  return { key: `failure:${sig}`, kind: 'failure', gate, title: `Falha recorrente em ${gate}: ${sig.split('|').slice(1).join(' | ').slice(0, 80)}`, files: filesOf(instances, ctx.root), reproduced: states >= ctx.config.min_occurrences, rank: { frequency: instances.length, cost, trend: slope, score }, evidence };
}

/** Failure clusters, reproduced first, by score (ties by key). */
export function failureClusters(signals, ctx) {
  const groups = new Map();
  for (const item of failureInstances(signals, ctx.root)) groups.set(item.sig, [...(groups.get(item.sig) ?? []), item]);
  const full = { ...ctx, signals, stats: runStats(signals.runs) };
  return [...groups].map(([sig, items]) => clusterGap(sig, items, full))
    .sort((a, b) => b.rank.score - a.rank.score || (a.key < b.key ? -1 : 1));
}
