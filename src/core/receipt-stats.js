import { readReceipts } from './receipt-store.js';

// Local cost per accepted task (spec 005, RF-11, RF-12, RF-13; blueprint P7).
// The same work varies up to 30x between runs, so the payload carries median
// and p90 only — never a mean. A task's cost sums every attempt of the issue
// (failed checks and discarded best-of-N candidates included). Nothing leaves
// the machine.

const total = (tokens = {}) => (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0);

export function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const spread = (values) => ({ median: percentile(values, 50), p90: percentile(values, 90) });

// A transcript is cumulative: keep the largest read per session. A `file`
// usage is one increment per receipt: each receipt is its own session.
function sessions(receipts) {
  const latest = new Map();
  for (const receipt of receipts) {
    const key = receipt.usage.session ?? receipt.receiptId;
    if (!latest.has(key) || total(receipt.usage.tokens) >= total(latest.get(key).tokens)) latest.set(key, receipt.usage);
  }
  return [...latest.values()];
}

function addTokens(sum, tokens = {}) {
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) sum[key] = (sum[key] ?? 0) + (tokens[key] ?? 0);
  return sum;
}

function taskOf(issue, receipts) {
  const parts = sessions(receipts.filter((receipt) => receipt.usage));
  if (!parts.length) return { issue, usage: null, tier: receipts.at(-1).tier ?? 'standard' };
  const costs = parts.map((part) => part.cost);
  const tokens = parts.reduce((sum, part) => addTokens(sum, part.tokens), {});
  return {
    issue, tier: receipts.at(-1).tier ?? parts.at(-1).tier ?? 'standard',
    models: [...new Set(parts.flatMap((part) => part.models ?? []))],
    usage: { tokens, turns: parts.reduce((sum, part) => sum + (part.turns ?? 0), 0), attempts: Math.max(...parts.map((part) => part.attempts ?? 1)) },
    cost: costs.every(Boolean) ? { currency: costs[0].currency, amount: costs.reduce((sum, cost) => sum + cost.amount, 0) } : null
  };
}

const accepted = (receipt) => receipt.status === 'passed' && receipt.capabilities?.accept?.status === 'passed';

function summarize(tasks) {
  const priced = tasks.filter((task) => task.cost);
  const cacheRate = (task) => { const t = task.usage.tokens; const base = t.input + t.cacheRead; return base ? t.cacheRead / base : null; };
  return {
    tasks: tasks.length,
    cost: priced.length === tasks.length && priced.length ? { currency: priced[0].cost.currency, ...spread(priced.map((task) => task.cost.amount)) } : null,
    tokens: spread(tasks.map((task) => total(task.usage.tokens))),
    turns: spread(tasks.map((task) => task.usage.turns)),
    attempts: spread(tasks.map((task) => task.usage.attempts)),
    cacheHitRate: spread(tasks.map(cacheRate))
  };
}

function groupBy(tasks, keys) {
  const groups = {};
  for (const task of tasks) for (const key of keys(task)) (groups[key] ??= []).push(task);
  return Object.fromEntries(Object.entries(groups).map(([key, items]) => [key, summarize(items)]));
}

function byIssue(receipts) {
  const issues = new Map();
  for (const receipt of receipts.filter((item) => item.issue)) issues.set(receipt.issue, [...(issues.get(receipt.issue) ?? []), receipt]);
  return [...issues].filter(([, items]) => items.some(accepted)).map(([issue, items]) => taskOf(issue, items));
}

export async function receiptStats(root, options = {}) {
  const since = options.since ? new Date(options.since).getTime() : null;
  const receipts = (await readReceipts(root)).filter((item) => !since || new Date(item.createdAt).getTime() >= since);
  const tasks = byIssue(receipts);
  const measured = tasks.filter((task) => task.usage);
  // Receipts 1.0 (no issue) cannot be tied to a task: they count as "no usage".
  const legacy = receipts.filter((item) => !item.issue).length;
  const counts = { receipts: receipts.length, accepted: tasks.length, withUsage: measured.length, withoutUsage: tasks.length - measured.length + legacy };
  if (!measured.length) return { status: 'skipped', reason: 'nenhuma tarefa aceita com usage: declare usage.adapter em .nano/project.yml', ...counts };
  const byTier = options.by === 'model' ? undefined : groupBy(measured, (task) => [task.tier]);
  const byModel = options.by === 'tier' ? undefined : groupBy(measured, (task) => task.models);
  return { status: 'passed', ...counts, overall: summarize(measured), ...(byTier ? { byTier } : {}), ...(byModel ? { byModel } : {}) };
}

// Human table for `nanoctl receipt stats` (ui-contract of spec 005).
const fmt = (spread, digits = 0) => (spread?.median == null ? '—' : `${spread.median.toFixed(digits)} / ${spread.p90.toFixed(digits)}`);

function rows(title, groups = {}) {
  const lines = Object.entries(groups).map(([key, item]) => `  ${key.padEnd(16)} ${String(item.tasks).padStart(6)}  ${(item.cost ? `${item.cost.currency} ${fmt(item.cost, 4)}` : '—').padEnd(24)} ${fmt(item.tokens).padEnd(20)} ${fmt(item.turns).padEnd(12)} ${fmt(item.cacheHitRate, 2)}`);
  return [`${title} (mediana / p90)`, `  ${'grupo'.padEnd(16)} ${'tarefas'.padStart(6)}  ${'custo'.padEnd(24)} ${'tokens'.padEnd(20)} ${'turnos'.padEnd(12)} cache`, ...lines];
}

export function renderStats(stats) {
  if (stats.status !== 'passed') return `receipt stats: ${stats.reason}\nreceipts: ${stats.receipts ?? 0} · sem usage: ${stats.withoutUsage ?? 0}`;
  const blocks = [rows('Geral', { todas: stats.overall })];
  if (stats.byTier) blocks.push(rows('Por faixa', stats.byTier));
  if (stats.byModel) blocks.push(rows('Por modelo', stats.byModel));
  const footer = `receipts: ${stats.receipts} · tarefas aceitas: ${stats.accepted} · sem usage: ${stats.withoutUsage}${stats.overall.cost ? '' : ' · declare preços em .nano/pricing.yml'}`;
  return [...blocks.map((block) => block.join('\n')), footer].join('\n\n');
}
