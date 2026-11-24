import { modelCost, readPricing, validatePricing } from './pricing.js';
import { TIERS } from './next.js';

// Billed cost and harness groups of `receipt stats` (spec 007, RF-A2-1..3,
// RF-A7-3). The headline is money per accepted task, billed by token type
// (input, output, cacheRead, cacheWrite each at its own price), not raw tokens.
// Receipts measured on different tools/list manifests never share a group: the
// group key is { tier, toolsHash }.

const TOKEN_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite'];
export const SMALL_SAMPLE = 5;
export const SMALL_SAMPLE_WARNING = `amostra pequena (< ${SMALL_SAMPLE} tarefas)`;
const round = (value, digits = 6) => Number(value.toFixed(digits));

export function percentile(values, p) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

// Nearest-rank quartiles and the coefficient of variation (population
// deviation over the mean). The mean only feeds cv: it never reaches the payload.
export function dispersion(values) {
  const list = values.filter(Number.isFinite);
  if (!list.length) return null;
  const center = list.reduce((sum, value) => sum + value, 0) / list.length;
  const deviation = Math.sqrt(list.reduce((sum, value) => sum + (value - center) ** 2, 0) / list.length);
  return { median: percentile(list, 50), p90: percentile(list, 90), p25: percentile(list, 25), p75: percentile(list, 75), cv: center ? round(deviation / center, 4) : 0 };
}

// Prices usable for billing, or why there are none.
export async function billingPricing(root) {
  const pricing = await readPricing(root);
  if (!pricing) return { pricing: null, reason: 'sem .nano/pricing.yml: custo faturado não calculado' };
  const errors = validatePricing(pricing);
  return errors.length ? { pricing: null, reason: errors[0] } : { pricing };
}

// A single-model part is billed at today's project prices. A multi-model part
// keeps the cost recorded at receipt time (priced per model and token type the
// same way): the receipt stores tokens per type, not per model.
function partBill(part, pricing) {
  const model = part.models?.length === 1 ? part.models[0] : null;
  const price = model ? pricing?.models?.[model] : null;
  if (price) return { currency: pricing.currency, amount: modelCost(part.tokens, price) };
  return part.cost ?? null;
}

const sameCurrency = (bills) => new Set(bills.map((bill) => bill.currency)).size === 1;

export function taskBill(parts, pricing) {
  const bills = parts.map((part) => partBill(part, pricing));
  if (!bills.length || bills.some((bill) => !bill) || !sameCurrency(bills)) return null;
  return { currency: bills[0].currency, amount: round(bills.reduce((sum, bill) => sum + bill.amount, 0)) };
}

export function billedCost(tasks, billing) {
  const bills = tasks.map((task) => task.billed);
  if (bills.length && bills.every(Boolean) && sameCurrency(bills)) {
    return { billedCostPerAccepted: { ...dispersion(bills.map((bill) => bill.amount)), currency: bills[0].currency } };
  }
  const missing = bills.filter((bill) => !bill).length;
  const reason = billing.reason ?? (missing ? `${missing} tarefa(s) sem preço do modelo em .nano/pricing.yml` : 'moedas diferentes entre tarefas');
  return { billedCostPerAccepted: null, reason };
}

export function tokenTotals(tasks) {
  return Object.fromEntries(TOKEN_KEYS.map((key) => [key, tasks.reduce((sum, task) => sum + (task.usage?.tokens?.[key] ?? 0), 0)]));
}

const spread = (values) => ({ median: percentile(values, 50), p90: percentile(values, 90) });

// RF-A7-3: autonomy of the tasks whose receipt carries it (receipt with --issue).
export function autonomySpread(tasks) {
  const measured = tasks.map((task) => task.autonomy).filter(Boolean);
  if (!measured.length) return null;
  const of = (key) => spread(measured.map((item) => item[key]));
  return { tasks: measured.length, humanSteps: of('humanSteps'), unattendedMaxS: of('unattendedMaxS'), checks: of('checks') };
}

export const sampleWarnings = (count) => (count < SMALL_SAMPLE ? [SMALL_SAMPLE_WARNING] : []);

function group(tasks, billing) {
  const { billedCostPerAccepted, reason } = billedCost(tasks, billing);
  return {
    key: { tier: tasks[0].tier, toolsHash: tasks[0].toolsHash }, tasks: tasks.length,
    billedCostPerAccepted, ...(reason ? { reason } : {}),
    tokens: tokenTotals(tasks), autonomy: autonomySpread(tasks), warnings: sampleWarnings(tasks.length)
  };
}

const keyOrder = (a, b) => TIERS.indexOf(a[0].tier) - TIERS.indexOf(b[0].tier) || String(a[0].toolsHash).localeCompare(String(b[0].toolsHash));

export function harnessGroups(tasks, billing) {
  const groups = new Map();
  for (const task of tasks) {
    const key = `${task.tier}\u0000${task.toolsHash ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  return [...groups.values()].sort(keyOrder).map((items) => group(items, billing));
}
