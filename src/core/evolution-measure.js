import { wilson, tInterval, compareIntervals, fitness, receiptFindings, matrixFitnessInput, matrixCandidate, NOISE } from './evolution-stats.js';
import { failureInstances } from './evolution-signals.js';
import { SELF_KINDS } from './evolution-inspect.js';
import { windowDays } from './evolution-proposals.js';

// Measuring a prediction (spec 007, RF-C1-11, RF-C1-12, RF-C1-15). Three
// sources: the eval matrix (verdict per metric and task), receipts in the
// window before x after the change (Wilson for rates, t for continuous
// values) and the self-inspection counts against the evidence. A prediction
// holds only in the predicted direction, outside the noise and by at least
// `delta` (relative).

const DAY_MS = 86400000;
const RECEIPT_METRICS = ['pass_rate', 'gate_failure_rate', 'signature_rate', 'human_steps', 'billed_cost'];

const split = (metric) => {
  const [name, ...rest] = String(metric).split(':');
  return [name, rest.join(':')];
};
const evalMetrics = (matrix) => new Set((matrix?.comparisons ?? []).map((item) => item.metric));

export function metricSource(metric, matrix) {
  const [name] = split(metric);
  if (evalMetrics(matrix).has(metric)) return 'eval';
  if (SELF_KINDS.includes(name)) return 'count';
  return RECEIPT_METRICS.includes(name) ? 'receipts' : 'unknown';
}

// --- Receipts window ---------------------------------------------------------

function hasSignature(receipt, sig, root) {
  return failureInstances({ receipts: [receipt], failures: [] }, root).some((item) => item.sig === sig);
}

function sample(receipts, metric, ctx) {
  const [name, arg] = split(metric);
  if (name === 'pass_rate') return wilson(receipts.filter((item) => item.status === 'passed').length, receipts.length);
  if (name === 'gate_failure_rate') {
    const ran = receipts.filter((item) => (item.checks ?? []).some((check) => check.name === arg));
    return wilson(ran.filter((item) => item.checks.some((check) => check.name === arg && check.status === 'failed')).length, ran.length);
  }
  if (name === 'signature_rate') return wilson(receipts.filter((item) => hasSignature(item, ctx.signature, ctx.root)).length, receipts.length);
  if (name === 'human_steps') return tInterval(receipts.filter((item) => item.autonomy).map((item) => item.autonomy.humanSteps));
  return tInterval(receipts.map((item) => item.usage?.cost?.amount));
}

/** Receipts before and after the change, the issue's own left out. */
export function receiptWindows(receipts, issue, t0, days) {
  const others = receipts.filter((item) => item.issue !== issue);
  const at = (item) => Date.parse(item.createdAt);
  return {
    before: others.filter((item) => at(item) < t0 && at(item) >= t0 - days * DAY_MS),
    after: others.filter((item) => at(item) > t0 && at(item) <= t0 + days * DAY_MS)
  };
}

/** Moment the change landed: the newest passed receipt of the issue. */
export function changeTime(receipts, issue) {
  const passed = receipts.filter((item) => item.issue === issue && item.status === 'passed').map((item) => Date.parse(item.createdAt)).filter(Number.isFinite);
  return passed.length ? Math.max(...passed) : null;
}

function measureReceipts(prediction, ctx) {
  const t0 = changeTime(ctx.receipts, ctx.issue);
  const days = windowDays(prediction.window);
  if (t0 === null) return { pending: `issue ${ctx.issue} sem receipt verde: nada para medir` };
  if (ctx.now < t0 + days * DAY_MS) return { pending: `janela termina em ${new Date(t0 + days * DAY_MS).toISOString().slice(0, 10)}` };
  const windows = receiptWindows(ctx.receipts, ctx.issue, t0, days);
  const [before, after] = [sample(windows.before, prediction.metric, ctx), sample(windows.after, prediction.metric, ctx)];
  if (before.n < 2 || after.n < 2) return { pending: `amostra pequena (antes ${before.n}, depois ${after.n})`, windows };
  const compared = compareIntervals(before, after, prediction.direction === 'up' ? 'higher' : 'lower');
  return { windows, before, after, verdict: compared.verdict, delta: compared.delta, moved: compared.verdict === 'ganho' ? prediction.direction : null };
}

// --- Eval and counts ---------------------------------------------------------

function measureEval(prediction, ctx) {
  const candidate = matrixCandidate(ctx.matrix, prediction.candidate);
  const task = prediction.task ?? 'Total';
  const found = (ctx.matrix.comparisons ?? []).find((item) => item.candidate === candidate && item.metric === prediction.metric && item.task === task);
  if (!found) return { pending: `matrix.json sem ${prediction.metric} em ${task} para ${candidate ?? '(sem candidato)'}` };
  const moved = (found.delta?.abs ?? 0) > 0 ? 'up' : 'down';
  return { candidate, task, verdict: found.verdict, delta: found.delta ?? null, moved: found.verdict === NOISE ? null : moved };
}

function measureCount(prediction, ctx) {
  const before = Number(ctx.evidence?.count ?? 0);
  const after = ctx.found[split(prediction.metric)[0]].length;
  const rel = before === 0 ? (after === 0 ? 0 : Infinity) : (after - before) / before;
  const moved = after === before ? null : (after > before ? 'up' : 'down');
  return { before: { n: 1, mean: before }, after: { n: 1, mean: after }, verdict: 'contagem', delta: { abs: after - before, rel: Math.round(rel * 10000) / 10000 }, moved };
}

/** Measured result of a prediction, or `{ pending }`. */
export function measure(prediction, ctx) {
  const source = metricSource(prediction.metric, ctx.matrix);
  if (source === 'eval') return { source, ...measureEval(prediction, ctx) };
  if (source === 'count') return { source, ...measureCount(prediction, ctx) };
  if (source === 'receipts') return { source, ...measureReceipts(prediction, ctx) };
  return { source, pending: `métrica desconhecida: ${prediction.metric}` };
}

/** `{ confirmed, reason }` of a measured prediction (RF-C1-12). */
export function judge(prediction, measured) {
  const rel = Math.abs(measured.delta?.rel ?? 0);
  if (measured.verdict === NOISE) return { confirmed: false, reason: `${prediction.metric}: diferença dentro do ruído (ICs sobrepostos)` };
  if (measured.moved !== prediction.direction) return { confirmed: false, reason: `${prediction.metric}: previsto ${prediction.direction}, medido ${measured.moved ?? 'sem mudança'}` };
  if (rel < Number(prediction.delta)) return { confirmed: false, reason: `${prediction.metric}: variação ${Math.round(rel * 100)}% < ${Math.round(prediction.delta * 100)}% previstos` };
  return { confirmed: true, reason: `${prediction.metric}: ${prediction.direction} ${Number.isFinite(rel) ? `${Math.round(rel * 100)}%` : 'a partir de zero'}, fora do ruído` };
}

/** Lexicographic fitness of the variant: eval when there is one, else receipts. */
export function variantFitness(measured, ctx) {
  if (ctx.matrix) return fitness(matrixFitnessInput(ctx.matrix, matrixCandidate(ctx.matrix, ctx.prediction?.candidate), ctx.config.held_out));
  const windows = measured.windows ?? { before: [], after: [] };
  const rate = (list) => wilson(list.filter((item) => item.status === 'passed').length, list.length);
  const cost = (list) => tInterval(list.map((item) => item.usage?.cost?.amount));
  return fitness({
    quality: [{ metric: 'pass_rate', ...compareIntervals(rate(windows.before), rate(windows.after), 'higher') }],
    efficiency: [{ metric: 'billed_cost', ...compareIntervals(cost(windows.before), cost(windows.after), 'lower') }],
    findings: receiptFindings(windows.after)
  });
}
