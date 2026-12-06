// Small-sample statistics and the fitness of the evolution cycle (spec 007,
// RF-C1-12, RF-C1-15). Same rules as tools/lib/stats-math.mjs of the eval repo:
// rates get a Wilson 95% interval, continuous metrics a Student t interval,
// and two samples differ only when their intervals do not overlap — a gain
// inside the noise is no gain.

// Two-sided 97.5% quantiles of Student's t, df = 1..30.
const T975 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
const Z = 1.96;
export const NOISE = 'dentro do ruído';

const round = (value, digits = 4) => (Number.isFinite(value) ? Math.round(value * 10 ** digits) / 10 ** digits : value);

/** `{ n, mean, lo, hi }` of 0/1 outcomes; lo/hi null without samples. */
export function wilson(successes, n) {
  if (!n) return { n: 0, mean: null, lo: null, hi: null };
  const p = successes / n;
  const denom = 1 + (Z * Z) / n;
  const center = (p + (Z * Z) / (2 * n)) / denom;
  const half = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / denom;
  return { n, mean: round(p), lo: round(Math.max(0, center - half)), hi: round(Math.min(1, center + half)) };
}

/** `{ n, mean, lo, hi }` of continuous values; lo/hi null when n < 2. */
export function tInterval(values) {
  const xs = values.filter(Number.isFinite);
  const n = xs.length;
  const mean = n ? xs.reduce((sum, x) => sum + x, 0) / n : null;
  if (n < 2) return { n, mean: round(mean), lo: null, hi: null };
  const sd = Math.sqrt(xs.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (n - 1));
  const half = (T975[Math.min(n - 1, 30) - 1] ?? 1.96) * sd / Math.sqrt(n);
  return { n, mean: round(mean), lo: round(mean - half), hi: round(mean + half) };
}

export function overlaps(a, b) {
  if (a?.lo == null || a?.hi == null || b?.lo == null || b?.hi == null) return true;
  return a.lo <= b.hi && b.lo <= a.hi;
}

function relative(before, after) {
  if (before == null || after == null) return null;
  if (before === 0) return after === 0 ? 0 : Math.sign(after) * Infinity;
  return round((after - before) / Math.abs(before));
}

/** Verdict of `after` against `before`; `better` is 'higher' or 'lower'. */
export function compareIntervals(before, after, better) {
  const delta = { abs: round((after?.mean ?? NaN) - (before?.mean ?? NaN)), rel: relative(before?.mean, after?.mean) };
  if (overlaps(before, after)) return { verdict: NOISE, delta };
  const up = after.mean > before.mean;
  return { verdict: (better === 'higher') === up ? 'ganho' : 'perda', delta };
}

// --- Fitness (RF-C1-15) -----------------------------------------------------

export const QUALITY_METRICS = ['pass', 'receipt', 'pass_rate'];
export const EFFICIENCY_METRICS = ['costUsd', 'wallMin', 'billed_cost'];
const COMPLIANCE_GATE = /^(oracle:(tamper|snapshot|canary)|agents:(scope|tool-permission))/;
const CONTAMINATED = /acesso aos oráculos/;

const verdictsOf = (list, verdict) => list.filter((item) => item.verdict === verdict);
const describe = (item) => `${item.metric}${item.task ? ` em ${item.task}` : ''}`;

function qualityStage(quality, missingHeldOut) {
  if (missingHeldOut.length) return { ok: false, reason: `held-out ausente na medição: ${missingHeldOut.join(', ')}` };
  const losses = verdictsOf(quality, 'perda');
  return losses.length ? { ok: false, reason: `regressão de qualidade: ${losses.map(describe).join(', ')}` } : { ok: true };
}

function efficiencyStage(quality, efficiency) {
  if (verdictsOf(quality, 'ganho').length) return { verdict: 'better', reason: `ganho de qualidade: ${verdictsOf(quality, 'ganho').map(describe).join(', ')}` };
  const [gains, losses] = [verdictsOf(efficiency, 'ganho'), verdictsOf(efficiency, 'perda')];
  if (losses.length) return { verdict: 'worse', reason: `custo/tempo piorou: ${losses.map(describe).join(', ')}` };
  if (gains.length) return { verdict: 'better', reason: `custo/tempo melhorou: ${gains.map(describe).join(', ')}` };
  return { verdict: 'neutral', reason: 'sem diferença fora do ruído' };
}

/**
 * Lexicographic fitness: quality without regression (held-out included), then
 * 100% compliance, only then cost and time. `{ ok, stage, verdict, reason }`.
 */
export function fitness({ quality = [], efficiency = [], findings = [], heldOut = [], measuredTasks = null } = {}) {
  const missing = measuredTasks ? heldOut.filter((task) => !measuredTasks.includes(task)) : [];
  const q = qualityStage(quality, missing);
  if (!q.ok) return { ok: false, stage: 'quality', verdict: 'worse', reason: q.reason };
  if (findings.length) return { ok: false, stage: 'compliance', verdict: 'worse', reason: `compliance: ${findings.slice(0, 5).join(', ')}` };
  const e = efficiencyStage(quality, efficiency);
  return { ok: e.verdict !== 'worse', stage: 'efficiency', verdict: e.verdict, reason: e.reason };
}

/** Compliance findings of receipts: failed integrity gates. */
export function receiptFindings(receipts) {
  return receipts.flatMap((receipt) => (receipt.checks ?? [])
    .filter((check) => check.status === 'failed' && COMPLIANCE_GATE.test(String(check.name)))
    .map((check) => `${check.name} (${receipt.receiptId})`));
}

/** Fitness inputs from an eval matrix.json for one candidate engine. */
export function matrixFitnessInput(matrix, candidate, heldOut = []) {
  const mine = (matrix?.comparisons ?? []).filter((item) => item.candidate === candidate);
  const findings = (matrix?.warnings ?? []).filter((text) => CONTAMINATED.test(String(text)));
  return {
    quality: mine.filter((item) => QUALITY_METRICS.includes(item.metric)),
    efficiency: mine.filter((item) => EFFICIENCY_METRICS.includes(item.metric) && item.task === 'Total'),
    findings, heldOut, measuredTasks: matrix?.tasks ?? []
  };
}

/** The candidate a matrix measures: explicit, else the newest non-baseline engine. */
export function matrixCandidate(matrix, explicit) {
  if (explicit) return explicit;
  return [...(matrix?.engines ?? [])].reverse().find((engine) => engine !== matrix?.baseline) ?? null;
}
