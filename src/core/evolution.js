import path from 'node:path';
import { readFileSync, promises as fs } from 'node:fs';
import { readText, writeText, exists, ensureDir } from './fs.js';
import { gitRun, headSha } from './git.js';
import { loadTraceInput } from './trace-input.js';
import { evolutionConfig, readSignals, failureClusters } from './evolution-signals.js';
import { selfInspection, selfGaps, evalGaps } from './evolution-inspect.js';
import { buildProposal, proposalId, predictionProblems, protectedClass } from './evolution-proposals.js';
import { measure, judge, variantFitness } from './evolution-measure.js';
import { renderDigest } from './evolution-digest.js';

// Self-evolution cycle (spec 007 C1). `scan` reads the project's own signals,
// finds and ranks gaps, writes the digest and one draft issue per top gap;
// `verify` measures a prediction and records the verdict. The engine never
// calls a model: it measures, judges and records; the host agent implements,
// a human merges. Every proposal and every final verdict — accepted AND
// rejected — is appended to .nano/evolution/variants.jsonl with its lineage.

const DIR = path.join('.nano', 'evolution');
const VARIANTS = path.join(DIR, 'variants.jsonl');
const DIGEST = path.join(DIR, 'digest.md');
const PROPOSALS = path.join(DIR, 'proposals');
const ENGINE = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const posix = (rel) => rel.split(path.sep).join('/');

async function readVariants(root) {
  const file = path.join(root, VARIANTS);
  if (!(await exists(file))) return [];
  return (await readText(file)).split('\n').filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

async function appendVariant(root, line) {
  await ensureDir(path.join(root, DIR));
  await fs.appendFile(path.join(root, VARIANTS), `${JSON.stringify(line)}\n`, 'utf8');
}

function failurePrediction(gap, windowDays) {
  return { metric: `signature_rate:${proposalId(gap.key)}`, direction: 'down', delta: 0.5, window: windowDays };
}

// Order: eval regressions, reproduced failure clusters by score, self-inspection (RF-C1-6).
async function gapsOf(root, signals, variants, ctx) {
  const failures = failureClusters(signals, ctx).filter((gap) => gap.reproduced).map((gap) => ({ ...gap, prediction: failurePrediction(gap, ctx.config.window_days) }));
  const found = await selfInspection(root, signals, variants, ctx);
  return [...evalGaps(signals.evalState.matrix, ctx.config.window_days), ...failures, ...selfGaps(found, ctx.config.window_days)];
}

async function writeProposal(root, gap, at) {
  const file = path.join(root, PROPOSALS, `${proposalId(gap.key)}.json`);
  const previous = await readText(file).then((text) => JSON.parse(text).issues?.[0]?.createdAt).catch(() => null);
  const proposal = buildProposal(gap, previous ?? at);
  await writeText(file, `${JSON.stringify(proposal, null, 2)}\n`);
  return { ...gap, proposal, file: posix(path.relative(root, file)) };
}

async function recordProposals(root, written, variants, at) {
  const known = new Set(variants.filter((line) => line.event === 'proposed').map((line) => line.id));
  const commit = await headSha(root);
  const fresh = written.filter((gap) => !known.has(gap.proposal.issues[0].id));
  for (const gap of fresh) {
    const issue = gap.proposal.issues[0];
    await appendVariant(root, { at, event: 'proposed', id: issue.id, issue: issue.id, kind: gap.kind, scope: issue.scope, humanOnly: issue.humanOnly, parent: { engine: ENGINE, commit }, diff: null, prediction: issue.prediction, evidence: issue.evidence, verdict: 'proposed' });
  }
  return fresh.length;
}

/** One cycle: signals → ranked gaps → digest + proposals (RF-C1-1..RF-C1-9). */
export async function evolveScan(root, options = {}) {
  const config = await evolutionConfig(root);
  const top = Number(options.top) > 0 ? Number(options.top) : config.top;
  const now = options.now ?? Date.now();
  const at = new Date(now).toISOString();
  const ctx = { root, now, config };
  const [signals, variants] = [await readSignals(root, config), await readVariants(root)];
  const gaps = await gapsOf(root, signals, variants, ctx);
  const written = [];
  for (const gap of gaps.slice(0, top)) written.push(await writeProposal(root, gap, at));
  await writeText(path.join(root, DIGEST), renderDigest({ at, gaps: written, total: gaps.length, signals, top }));
  const recorded = await recordProposals(root, written, variants, at);
  return { status: 'passed', digest: posix(DIGEST), total: gaps.length, top, recorded, gaps: written.map(summary) };
}

function summary(gap) {
  const issue = gap.proposal.issues[0];
  return { id: issue.id, kind: gap.kind, title: gap.title, rank: gap.rank, scope: issue.scope, humanOnly: issue.humanOnly, prediction: issue.prediction, proposal: gap.file };
}

// --- verify (RF-C1-11..RF-C1-16) ----------------------------------------------

async function findIssue(root, id) {
  const file = path.join(root, PROPOSALS, `${id}.json`);
  if (await exists(file)) return JSON.parse(await readText(file)).issues?.find((issue) => issue.id === id) ?? null;
  const input = await loadTraceInput(root, { optional: true }).catch(() => null);
  return input?.issues.find((issue) => issue.id === id) ?? null;
}

async function touchedProtected(root, parent) {
  const head = await headSha(root);
  if (!parent || !head || parent === head) return { diff: parent && head ? `${parent}..${head}` : null, files: [] };
  const result = await gitRun(root, ['diff', '--name-only', `${parent}..${head}`]);
  const files = result.ok ? result.stdout.split(/\r?\n/).filter((file) => file && protectedClass(file)) : [];
  return { diff: `${parent}..${head}`, files };
}

function verdictOf(measured, judged, fit, guard) {
  if (guard.files.length) return { verdict: 'blocked', recommendation: 'human-review', reason: `diff toca plano de controle ou a própria fitness: ${guard.files.slice(0, 5).join(', ')}` };
  if (measured.pending) return { verdict: 'pending', recommendation: 'wait', reason: measured.pending };
  if (!fit.ok) return { verdict: 'refuted', recommendation: 'revert', reason: `fitness (${fit.stage}): ${fit.reason}` };
  return judged.confirmed ? { verdict: 'confirmed', recommendation: 'keep', reason: judged.reason } : { verdict: 'refuted', recommendation: 'revert', reason: judged.reason };
}

function nextOf(issue, decided) {
  if (decided.verdict === 'confirmed' || decided.verdict === 'pending') return [];
  const why = decided.verdict === 'blocked' ? `variante ${issue} precisa de revisão humana: ${decided.reason}` : `predição de ${issue} refutada: reverta a mudança (humano), mesmo que pareça boa — ${decided.reason}`;
  return [{ tool: null, args: {}, cli: '', why, fix: [`registro em ${posix(VARIANTS)}; o engine não reverte nem faz merge`], model_hint: 'capable' }];
}

async function verifyContext(root, issue, options) {
  const config = await evolutionConfig(root);
  const signals = await readSignals(root, config);
  const ctx = { root, now: options.now ?? Date.now(), config, matrix: signals.evalState.matrix, receipts: signals.receipts, issue: issue.id, evidence: issue.evidence, signature: issue.evidence?.signature, prediction: issue.prediction };
  return { ...ctx, found: await selfInspection(root, signals, await readVariants(root), ctx) };
}

async function loadEvolutionIssue(root, options) {
  const id = String(options.issue ?? '').trim();
  if (!id) throw new Error('evolve verify: informe --issue <id>');
  const issue = await findIssue(root, id);
  if (!issue) throw new Error(`evolve verify: issue não encontrada em ${posix(PROPOSALS)} nem no trace-input: ${id}`);
  const problems = predictionProblems(issue.prediction);
  if (problems.length) throw new Error(`evolve verify: predição inválida em ${id}: ${problems.join('; ')}`);
  return { id, issue };
}

async function decide(root, id, issue, options) {
  const ctx = await verifyContext(root, issue, options);
  const measured = measure(issue.prediction, ctx);
  const fit = variantFitness(measured, ctx);
  const parent = (await readVariants(root)).find((line) => line.id === id && line.event === 'proposed')?.parent ?? null;
  const guard = await touchedProtected(root, parent?.commit);
  const decided = verdictOf(measured, judge(issue.prediction, measured), fit, guard);
  return { at: new Date(ctx.now).toISOString(), event: 'verdict', id, issue: id, scope: issue.scope ?? null, humanOnly: Boolean(issue.humanOnly), parent, diff: guard.diff, prediction: issue.prediction, metrics: metricsOf(measured), fitness: fit, ...decided };
}

/** Measures the prediction of an evolution issue and records the verdict. */
export async function evolveVerify(root, options = {}) {
  const { id, issue } = await loadEvolutionIssue(root, options);
  const line = await decide(root, id, issue, options);
  const recorded = line.verdict !== 'pending';
  if (recorded) await appendVariant(root, line);
  return { status: ['confirmed', 'pending'].includes(line.verdict) ? 'passed' : 'failed', recorded, ...line, next: nextOf(id, line) };
}

function metricsOf(measured) {
  const { windows, ...rest } = measured;
  return windows ? { ...rest, samples: { before: windows.before.length, after: windows.after.length } } : rest;
}
