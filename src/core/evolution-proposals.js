import { createHash } from 'node:crypto';
import { controlActionFor } from './planes.js';
import { matchesAny } from './scope.js';

// Issue proposals of the evolution cycle (spec 007, RF-C1-7..RF-C1-10,
// RF-C1-16). A gap becomes a draft issue in the trace-input format, written
// under .nano/evolution/proposals — never on the board. Every proposal carries
// evidence (receipt/run ids, counts) and a falsifiable prediction; a gap in a
// policy, gate, permission, budget or the eval suite is born human-only. The
// classification reuses planes.js: the cycle can never call a change to its
// own fitness, eval or oracles data-plane work.

export const EVOLUTION_LABELS = ['evolution', 'type:evolution'];
const POLICY_KINDS = new Set(['gate-never-exercised', 'command-never-run']);
const INTEGRITY_GATE = /^(oracle:|verification:|agents:(scope|tool-permission)|context:)/;
// The cycle's own fitness: changing it is changing the judge.
const FITNESS_PATHS = ['src/core/evolution*.js'];
const DIRECTIONS = ['up', 'down'];

const lower = (value) => String(value ?? '').toLowerCase();
const slash = (file) => String(file ?? '').split('\\').join('/').replace(/^\.\//, '');

export const proposalId = (key) => `EVO-${createHash('sha256').update(String(key)).digest('hex').slice(0, 8)}`;

/** Control-plane or fitness class of a file, or null when it is data plane. */
export function protectedClass(file) {
  const rel = slash(file);
  return controlActionFor(rel) ?? (matchesAny(rel, FITNESS_PATHS) ? 'evolution_fitness' : null);
}

/** `{ scope, humanOnly, reason? }` of a gap (RF-C1-9). */
export function gapScope(gap) {
  if (POLICY_KINDS.has(gap.kind)) return { scope: 'policy', humanOnly: true, reason: `${gap.kind}: gate e catálogo são plano de controle` };
  if (gap.gate && INTEGRITY_GATE.test(gap.gate)) return { scope: 'policy', humanOnly: true, reason: `gate de integridade (${gap.gate})` };
  const file = (gap.files ?? []).find((item) => protectedClass(item));
  if (file) return { scope: 'policy', humanOnly: true, reason: `${file}: ${protectedClass(file)}` };
  return { scope: 'harness', humanOnly: false };
}

// --- Validation (DoR, RF-C1-10) --------------------------------------------

export function isEvolutionIssue(issue) {
  return lower(issue?.type) === 'evolution' || (issue?.labels ?? []).some((label) => EVOLUTION_LABELS.includes(lower(label)));
}

const nonEmpty = (value) => Array.isArray(value) && value.length > 0;

export function validEvidence(evidence) {
  if (!evidence || typeof evidence !== 'object') return false;
  return Number(evidence.count) > 0 || ['receipts', 'runs', 'issues', 'sources'].some((key) => nonEmpty(evidence[key]));
}

/** Window in days: a number or "14d". NaN when absent or invalid. */
export function windowDays(window) {
  const raw = typeof window === 'object' && window ? window.days : window;
  const match = String(raw ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*d?$/i);
  return match ? Number(match[1]) : NaN;
}

/** Problems of a prediction; empty when it is falsifiable. */
export function predictionProblems(prediction) {
  if (!prediction || typeof prediction !== 'object') return ['prediction ausente'];
  const problems = [];
  if (!String(prediction.metric ?? '').trim()) problems.push('metric vazia');
  if (!DIRECTIONS.includes(prediction.direction)) problems.push('direction deve ser up ou down');
  if (!(Number(prediction.delta) >= 0)) problems.push('delta deve ser número ≥ 0');
  if (!(windowDays(prediction.window) > 0)) problems.push('window deve ser dias > 0');
  return problems;
}

const gap = (kind, entityId, message, fix) => ({ kind, severity: 'blocker', entityId, message, evidence: {}, fix: [fix] });

/** Blocker gaps of an evolution issue without evidence or prediction. */
export function evolutionGaps(issue) {
  if (!isEvolutionIssue(issue)) return [];
  const gaps = [];
  if (!validEvidence(issue.evidence)) gaps.push(gap('evolution-evidence', issue.id, 'Issue de evolução sem evidence (ids de receipt/run e contagens).', 'preencha evidence na issue: { count, receipts, runs, issues } — nanoctl evolve scan gera a proposta com ela'));
  const problems = predictionProblems(issue.prediction);
  if (problems.length) gaps.push(gap('evolution-prediction', issue.id, `Issue de evolução sem predição falsificável: ${problems.join('; ')}.`, 'preencha prediction: { metric, direction: "up"|"down", delta, window } — sem predição não há como reverter'));
  return gaps;
}

// --- Proposal (RF-C1-7, RF-C1-8) -------------------------------------------

function criterion(id, prediction) {
  const sign = prediction.direction === 'down' ? 'cai' : 'sobe';
  return { id: 'CA-1', text: `nanoctl evolve verify --issue ${id} confirma: ${prediction.metric} ${sign} ≥ ${Math.round(prediction.delta * 100)}% em ${windowDays(prediction.window)} dias, fora do ruído`, testCommandRef: null };
}

/** Draft issue of a gap, as a trace-input fragment. */
export function buildProposal(gap, createdAt) {
  const id = proposalId(gap.key);
  const scope = gapScope(gap);
  const labels = [...EVOLUTION_LABELS, `scope:${scope.scope}`, ...(scope.humanOnly ? ['human-only'] : [])];
  const issue = {
    id, title: gap.title, state: 'open', column: 'Backlog', labels, requirementIds: ['REQ-EVOLUTION'],
    files: gap.files ?? [], acceptanceCriteria: [criterion(id, gap.prediction)],
    type: 'evolution', scope: scope.scope, humanOnly: scope.humanOnly, ...(scope.reason ? { scopeReason: scope.reason } : {}),
    evidence: gap.evidence, prediction: gap.prediction, createdAt
  };
  return { schemaVersion: '1.0', requirements: [{ id: 'REQ-EVOLUTION', text: 'Ciclo de auto-evolução (spec 007 C1)' }], issues: [issue] };
}
