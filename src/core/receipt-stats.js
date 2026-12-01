import { readReceipts } from './receipt-store.js';
import { percentile, billingPricing, taskBill, billedCost, tokenTotals, autonomySpread, harnessGroups, sampleWarnings } from './receipt-groups.js';
import { failedParts, isAccepted } from './receipt-measures.js';

export { percentile };
export { renderStats } from './receipt-stats-view.js';

// Local cost per accepted task (spec 005, RF-11, RF-12, RF-13; blueprint P7).
// The same work varies up to 30x between runs, so the payload carries median
// and p90 (plus quartiles and cv for the billed cost, spec 007 RF-A2-3) — never
// a mean. A task's cost sums every attempt of the issue (failed checks and
// discarded best-of-N candidates included). Nothing leaves the machine.
// Spec 007 (RF-A2-2): a task is an issue measured on one tools/list manifest;
// attempts under another manifest are another harness and never mix with it.

const total = (tokens = {}) => (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0);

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

// The newest receipt of the task decides tier, manifest and autonomy (cumulative).
function taskIdentity(issue, receipts) {
  const last = receipts.at(-1);
  return { issue, tier: last.tier ?? last.usage?.tier ?? 'standard', toolsHash: last.harness?.toolsHash ?? null, autonomy: receipts.findLast((item) => item.autonomy)?.autonomy ?? null };
}

function taskOf(issue, receipts, pricing) {
  const parts = sessions(receipts.filter((receipt) => receipt.usage));
  const identity = taskIdentity(issue, receipts);
  if (!parts.length) return { ...identity, usage: null };
  const costs = parts.map((part) => part.cost);
  const tokens = parts.reduce((sum, part) => addTokens(sum, part.tokens), {});
  return {
    ...identity, models: [...new Set(parts.flatMap((part) => part.models ?? []))],
    usage: { tokens, turns: parts.reduce((sum, part) => sum + (part.turns ?? 0), 0), attempts: Math.max(...parts.map((part) => part.attempts ?? 1)) },
    cost: costs.every(Boolean) ? { currency: costs[0].currency, amount: costs.reduce((sum, cost) => sum + cost.amount, 0) } : null,
    billed: taskBill(parts, pricing)
  };
}

const accepted = isAccepted;

function summarize(tasks) {
  const priced = tasks.filter((task) => task.cost);
  const cacheRate = (task) => { const t = task.usage.tokens; const base = t.input + t.cacheRead; return base ? t.cacheRead / base : null; };
  return {
    tasks: tasks.length,
    cost: priced.length === tasks.length && priced.length ? { currency: priced[0].cost.currency, ...spread(priced.map((task) => task.cost.amount)) } : null,
    tokens: spread(tasks.map((task) => total(task.usage.tokens))),
    turns: spread(tasks.map((task) => task.usage.turns)),
    attempts: spread(tasks.map((task) => task.usage.attempts)),
    cacheHitRate: spread(tasks.map(cacheRate)),
    cacheReadRatio: spread(tasks.map(cacheRate)), // spec 008 name (RF-RCP-2); cacheHitRate stays for readers of 1.3
    autonomy: autonomySpread(tasks)
  };
}

function groupBy(tasks, keys) {
  const groups = {};
  for (const task of tasks) for (const key of keys(task)) (groups[key] ??= []).push(task);
  return Object.fromEntries(Object.entries(groups).map(([key, items]) => [key, summarize(items)]));
}

function byIssue(receipts, pricing) {
  const tasks = new Map();
  for (const receipt of receipts.filter((item) => item.issue)) {
    const key = `${receipt.issue}\u0000${receipt.harness?.toolsHash ?? ''}`;
    tasks.set(key, [...(tasks.get(key) ?? []), receipt]);
  }
  return [...tasks.values()].filter((items) => items.some(accepted)).map((items) => taskOf(items[0].issue, items, pricing));
}

// Spec 008, RF-RCP-3: billed cost of every session (issue + transcript) that
// never reached accept, accepted issues or not, on the manifest of the tasks.
function failedCost(receipts, measured, pricing) {
  const hash = measured[0].toolsHash;
  const parts = failedParts(receipts.filter((item) => item.issue && (item.harness?.toolsHash ?? null) === hash));
  const bill = parts.length ? taskBill(parts, pricing) : null;
  if (parts.length && !bill) return { failedAttemptCost: null, failedAttemptCostReason: 'tentativa sem preço do modelo em .nano/pricing.yml' };
  return { failedAttemptCost: { ...(bill ?? { currency: measured[0].billed?.currency ?? null, amount: 0 }), sessions: parts.length } };
}

// Views that aggregate every task (headline, overall, byTier, byModel) exist
// only while all tasks share one manifest; otherwise `groups` is the answer.
function wholeViews(measured, billing, options, receipts) {
  if (new Set(measured.map((task) => task.toolsHash)).size > 1) {
    return { billedCostPerAccepted: null, billedCostReason: 'manifestos de harness diferentes (toolsHash): veja groups' };
  }
  const { billedCostPerAccepted, reason } = billedCost(measured, billing);
  const byTier = options.by === 'model' ? undefined : groupBy(measured, (task) => [task.tier]);
  const byModel = options.by === 'tier' ? undefined : groupBy(measured, (task) => task.models);
  return {
    billedCostPerAccepted, ...(reason ? { billedCostReason: reason } : {}), ...failedCost(receipts, measured, billing.pricing), warnings: sampleWarnings(measured.length), tokens: tokenTotals(measured),
    overall: summarize(measured), ...(byTier ? { byTier } : {}), ...(byModel ? { byModel } : {})
  };
}

export async function receiptStats(root, options = {}) {
  const since = options.since ? new Date(options.since).getTime() : null;
  const receipts = (await readReceipts(root)).filter((item) => !since || new Date(item.createdAt).getTime() >= since);
  const billing = await billingPricing(root);
  const tasks = byIssue(receipts, billing.pricing);
  const measured = tasks.filter((task) => task.usage);
  // Receipts 1.0 (no issue) cannot be tied to a task: they count as "no usage".
  const legacy = receipts.filter((item) => !item.issue).length;
  const counts = { receipts: receipts.length, accepted: tasks.length, withUsage: measured.length, withoutUsage: tasks.length - measured.length + legacy };
  if (!measured.length) return { status: 'skipped', reason: 'nenhuma tarefa aceita com usage: declare usage.adapter em .nano/project.yml', ...counts };
  return { status: 'passed', ...counts, ...wholeViews(measured, billing, options, receipts), groups: harnessGroups(measured, billing) };
}
