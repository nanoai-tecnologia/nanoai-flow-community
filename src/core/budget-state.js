// Tier budget state for `next` (spec 005 RF-22; spec 007 RF-A6-1): exceeded,
// or at/above warn_pct with the numbers. Moved out of next.js unchanged; next.js
// re-exports it.

// Spec 007, RF-A6-1: share of the tier budget that triggers the progress step.
export const WARN_PCT_DEFAULT = 70;
const thousands = (value) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

// Dimensions (tokens, turns) at or above warn_pct, with their numbers.
function budgetWarning(used, budget, tier) {
  const warnPct = Number(budget.warn_pct) > 0 ? Number(budget.warn_pct) : WARN_PCT_DEFAULT;
  const dims = [['tokens', used.tokens, budget.tokens], ['turnos', used.turns, budget.turns]]
    .filter(([, value, limit]) => Number.isFinite(limit) && limit > 0 && (value / limit) * 100 >= warnPct);
  if (!dims.length) return null;
  const pct = Math.floor(Math.max(...dims.map(([, value, limit]) => (value / limit) * 100)));
  return { pct, detail: dims.map(([name, value, limit]) => `${name} ${thousands(value)}/${thousands(limit)}`).join(', '), ...(tier ? { tier } : {}) };
}

export function budgetState(usage, budget, tier) {
  if (!usage || !budget) return null;
  const used = { tokens: (usage.tokens?.input ?? 0) + (usage.tokens?.output ?? 0), turns: usage.turns ?? 0 };
  const overTurns = Number.isFinite(budget.turns) && used.turns > budget.turns;
  const overTokens = Number.isFinite(budget.tokens) && used.tokens > budget.tokens;
  if (!overTurns && !overTokens) {
    const warning = budgetWarning(used, budget, tier);
    return warning ? { exceeded: false, warning } : { exceeded: false };
  }
  const detail = overTurns ? `turnos ${usage.turns}/${budget.turns}` : `tokens ${used.tokens}/${budget.tokens}`;
  return { exceeded: true, fix: [`.nano/policies/ceremony.yml budget: ${detail}; humano decide subir a faixa ou encerrar.`] };
}
