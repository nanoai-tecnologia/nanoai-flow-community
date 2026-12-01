// Tier budget state for `next` (spec 005 RF-22; spec 007 RF-A6-1; spec 008
// RF-ORC-1): exceeded (enforced or not), or at/above warn_pct with the numbers.
// next.js re-exports it.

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

// Spec 008, RF-ORC-1: a blown budget binds (`enforce`) only without verifiable
// progress since the last flow call that found it blown; with progress the
// agent goes on behind the progress step (a blind cap loses solvable tasks).
export function budgetState(usage, budget, tier, progressed = false) {
  if (!usage || !budget) return null;
  const used = { tokens: (usage.tokens?.input ?? 0) + (usage.tokens?.output ?? 0), turns: usage.turns ?? 0 };
  const overTurns = Number.isFinite(budget.turns) && used.turns > budget.turns;
  const overTokens = Number.isFinite(budget.tokens) && used.tokens > budget.tokens;
  const warning = budgetWarning(used, budget, tier);
  if (!overTurns && !overTokens) return warning ? { exceeded: false, warning } : { exceeded: false };
  const detail = overTurns ? `turnos ${usage.turns}/${budget.turns}` : `tokens ${used.tokens}/${budget.tokens}`;
  if (progressed) return { exceeded: true, enforce: false, warning: { pct: 100, ...(tier ? { tier } : {}), ...warning, detail: `${warning?.detail ?? detail}; estourado, com progresso verificável` } };
  return { exceeded: true, enforce: true, fix: [`.nano/policies/ceremony.yml budget: ${detail}; humano decide subir a faixa ou encerrar.`] };
}
