import { readReceipts } from './receipt-store.js';

// Spec 008, F1-RCP (receipt 1.4): turns, the cache-read share and the cost of
// the attempts that never reached accept, so failed work stops hiding inside
// the headline cost. Arithmetic over data the engine already has (RNF-02).

const round = (value, digits) => Number(value.toFixed(digits));
const total = (tokens = {}) => (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.cacheRead ?? 0) + (tokens.cacheWrite ?? 0);
export const isAccepted = (receipt) => receipt.status === 'passed' && receipt.capabilities?.accept?.status === 'passed';

// RF-RCP-1: the host's turns when usage has them; else the agent steps `next` handed out.
export function turnsOf(usage, agentSteps) {
  if (usage?.turns > 0) return { turns: usage.turns, turnsSource: 'usage' };
  return agentSteps > 0 ? { turns: agentSteps, turnsSource: 'next' } : {};
}

// RF-RCP-2: cacheRead / (input + cacheRead); absent without cacheRead.
export function cacheReadRatio(tokens) {
  const read = tokens?.cacheRead;
  const base = (tokens?.input ?? 0) + (read ?? 0);
  return Number.isFinite(read) && base > 0 ? round(read / base, 4) : undefined;
}

export const sessionKey = (receipt) => `${receipt.issue ?? ''}\u0000${receipt.usage?.session ?? receipt.receiptId}`;

// Usage of each session (issue + transcript) with no accepted receipt. A
// transcript is cumulative: its largest read stands for the whole session.
export function failedParts(receipts, skip) {
  const sessions = new Map();
  for (const receipt of receipts.filter((item) => item.usage)) {
    const key = sessionKey(receipt);
    const seen = sessions.get(key) ?? { usage: receipt.usage, accepted: false };
    if (total(receipt.usage.tokens) >= total(seen.usage.tokens)) seen.usage = receipt.usage;
    sessions.set(key, { ...seen, accepted: seen.accepted || isAccepted(receipt) });
  }
  return [...sessions].filter(([key, item]) => key !== skip && !item.accepted).map(([, item]) => item.usage);
}

// RF-RCP-3: recorded cost of the issue's other sessions that never reached
// accept; 0 when there were none, absent when one of them has no price.
export function failedAttemptCost(receipts, issue, usage) {
  if (!usage?.cost) return undefined;
  const skip = sessionKey({ issue, usage, receiptId: null });
  const costs = failedParts(receipts.filter((item) => item.issue === issue), skip).map((part) => part.cost);
  if (costs.some((cost) => !cost || cost.currency !== usage.cost.currency)) return undefined;
  return { currency: usage.cost.currency, amount: round(costs.reduce((sum, cost) => sum + cost.amount, 0), 6), sessions: costs.length };
}

// Fields the receipt 1.4 adds; receipts are read only with an issue and usage.
export async function receiptMeasures(root, usage, options = {}) {
  const failed = options.issue && usage?.cost ? failedAttemptCost(await readReceipts(root), String(options.issue), usage) : undefined;
  const ratio = cacheReadRatio(usage?.tokens);
  return { ...turnsOf(usage, options.agentSteps), ...(ratio === undefined ? {} : { cacheReadRatio: ratio }), ...(failed ? { failedAttemptCost: failed } : {}) };
}
