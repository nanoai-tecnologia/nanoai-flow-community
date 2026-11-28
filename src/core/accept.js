import { loadTraceInput, TRACE_SCHEMA_VERSION } from './trace-input.js';
import { runAcceptanceCommand } from './acceptance-runner.js';
import { writeJsonReport, writeMarkdownReport, statusFromGaps } from './report.js';
import { tierContext, tierOf, relaxForTier, tierGaps } from './accept-tier.js';
import { mutationStep } from './mutation-gate.js';
import { hiddenEvidence, hiddenGaps, isHiddenCriterion } from './hidden-checks.js';
import { releasedFindings } from './tamper.js';
import { inProgress } from './workflow-progress.js';

const gap = (kind, severity, entityId, message, evidence = {}) => ({ kind, severity, entityId, message, evidence });
const lower = (value) => String(value ?? '').toLowerCase();
// Hidden criteria and canaries are the project's to verify, never the agent's to mark (RF-B3-2).
const unmarked = (issue) => issue.acceptanceCriteria.filter((criterion) => !criterion.checked && !isHiddenCriterion(criterion));

function isDone(issue, workflow) {
  return workflow.doneStates.includes(lower(issue.state)) || workflow.doneStates.includes(lower(issue.column));
}

function isDoing(issue, workflow) {
  return inProgress(workflow, issue.state) || inProgress(workflow, issue.column);
}

function historyColumns(issue) {
  return issue.columnHistory.map((event) => typeof event === 'string' ? event : event?.column ?? event?.to ?? event?.state).filter(Boolean);
}

function skippedWorkflow(issue, sequence) {
  if (!sequence.length) return [];
  const positions = new Map(sequence.map((column, index) => [lower(column), index]));
  const columns = historyColumns(issue);
  const gaps = [];
  for (let current = 1; current < columns.length; current += 1) {
    const before = positions.get(lower(columns[current - 1]));
    const after = positions.get(lower(columns[current]));
    if (before !== undefined && after !== undefined && after > before + 1) gaps.push(gap('skipped-workflow', 'blocker', issue.id, `Workflow pulado: ${columns[current - 1]} → ${columns[current]}.`, { from: columns[current - 1], to: columns[current] }));
  }
  return gaps;
}

function branchRegex(pattern) {
  try { return new RegExp(pattern); } catch { return /^(feat|fix|chore|hotfix|release)\//; }
}

async function criterionEvidence(root, issue, options) {
  const evidence = [];
  for (const criterion of issue.acceptanceCriteria) {
    if (!criterion.checked || isHiddenCriterion(criterion)) continue;
    const result = await runAcceptanceCommand(root, criterion.testCommandRef, { execute: options.runTests !== false, memo: options.memo });
    evidence.push({ criterionId: criterion.id, text: criterion.text, ...result });
  }
  return evidence;
}

function changeRequestGaps(issue, input, closed) {
  const gaps = [];
  if (closed && !issue.changeRequests.length) gaps.push(gap('closed-without-change-request', 'high', issue.id, 'Issue fechada sem change request vinculada.'));
  const offPattern = issue.changeRequests.filter((change) => change.sourceBranch && !branchRegex(input.workflow.branchPattern).test(change.sourceBranch));
  if (offPattern.length) gaps.push(gap('change-request-off-pattern', 'high', issue.id, 'Change request fora da convenção de branch.', { changeRequests: offPattern.map((item) => ({ id: item.id, sourceBranch: item.sourceBranch })) }));
  const merged = issue.changeRequests.some((change) => lower(change.state) === 'merged');
  if (closed && issue.changeRequests.length && !merged) gaps.push(gap('closed-with-unmerged-change-request', 'blocker', issue.id, 'Issue fechada sem change request mergeada.', { states: issue.changeRequests.map((change) => ({ id: change.id, state: change.state })) }));
  return gaps;
}

function workflowStateGaps(issue, input, closed, doing, started) {
  const gaps = [];
  if (closed && issue.column && !input.workflow.doneStates.includes(lower(issue.column))) gaps.push(gap('stale-column', 'high', issue.id, 'Issue concluída permanece fora de uma coluna final.', { column: issue.column }));
  if (started && !issue.assignees.length) gaps.push(gap('started-without-assignee', 'high', issue.id, 'Trabalho iniciado sem responsável atribuído.'));
  if (started && !doing && !closed) gaps.push(gap('started-not-in-doing', 'high', issue.id, 'Há sinal de trabalho iniciado, mas o status não está em andamento.', { state: issue.state, column: issue.column }));
  if (closed && !issue.acceptanceCriteria.length) gaps.push(gap('no-criteria', 'high', issue.id, 'Issue fechada sem critérios de aceite verificáveis.'));
  return gaps;
}

function structuralGaps(issue, input) {
  const closed = isDone(issue, input.workflow);
  const doing = isDoing(issue, input.workflow);
  const history = historyColumns(issue).map(lower);
  const started = closed || issue.started || issue.changeRequests.length > 0 || doing || history.some((column) => input.workflow.doingStates.includes(column));
  const pending = unmarked(issue);
  const gaps = [];
  if (closed && pending.length) gaps.push(gap('closed-with-pending', 'blocker', issue.id, 'Issue fechada com critérios de aceite pendentes.', { criterionIds: pending.map((criterion) => criterion.id) }));
  return [...gaps, ...changeRequestGaps(issue, input, closed), ...workflowStateGaps(issue, input, closed, doing, started), ...skippedWorkflow(issue, input.workflow.sequence)];
}

// `accept --issue` answers, in its first call, what the issue still owes once
// the agent records progress on the board: unmarked criteria, and the card in
// progress with an assignee as soon as there is a sign the work started (a
// change request, a column). Before, the first accept passed with no criterion
// marked and these gaps surfaced one per later call, each accept a suite run
// (eval of spec 007: 2 extra accepts per task). They are advisories (medium):
// the accept still passes, so a flow that only follows `next` keeps going
// (spec 005, CA-05); the board is the agent's to update, never the engine's.
function upcomingGaps(issue, input, current) {
  if (isDone(issue, input.workflow)) return [];
  const pending = unmarked(issue);
  const advisories = [];
  if (pending.length) advisories.push(gap('criteria-pending', 'medium', issue.id, `Critérios ainda não marcados: ${pending.map((criterion) => criterion.id).join(', ')}. Marque os atendidos, com testCommandRef, antes de fechar a issue.`, { criterionIds: pending.map((criterion) => criterion.id) }));
  const raised = new Set(current.map((item) => item.kind));
  const needs = [];
  if (!isDoing(issue, input.workflow) && !raised.has('started-not-in-doing')) needs.push('coluna em andamento');
  if (!issue.assignees.length && !raised.has('started-without-assignee')) needs.push('responsável atribuído');
  if (needs.length) advisories.push(gap('board-on-start', 'medium', issue.id, `Ao registrar início (change request, coluna), o quadro vai exigir: ${needs.join(' e ')}. Atualize junto, num passo só.`, { needs }));
  return advisories;
}

/**
 * What the first accept would warn about (criteria to mark, card to move), said
 * with the green check instead: the agent updates the board once and the first
 * accept passes clean — the eval showed a second accept per task just for this.
 */
export async function acceptPreview(root, issueId, inputPath) {
  const input = await loadTraceInput(root, { inputPath, optional: true }).catch(() => null);
  const issue = input?.issues.find((item) => item.id === issueId);
  return issue ? upcomingGaps(issue, input, []).map((item) => item.message) : [];
}

function renderMarkdown(report) {
  const lines = ['# ACCEPTANCE — Gate de aceite', '', `Status: **${report.status}**`, `Issues avaliadas: **${report.summary.issueCount}**`, `Critérios verificados: **${report.summary.verifiedCriteria}/${report.summary.checkedCriteria}**`, `Referências declaradas: **${report.summary.declaredCriteria}**`, `Gaps: **${report.summary.gapCount}**`, '', '## Gaps'];
  if (!report.gaps.length) lines.push('', '- Nenhum falso sinal de conclusão encontrado.');
  for (const item of report.gaps) lines.push('', `- **${item.severity.toUpperCase()} · ${item.kind} · ${item.entityId}** — ${item.message}`);
  lines.push('', '## Evidências de critérios');
  if (!report.evidence.length) lines.push('', '- Nenhum critério marcado com referência de teste.');
  for (const item of report.evidence) lines.push('', `- **${item.issueId}/${item.criterionId}** — ${item.status} · \`${item.commandRef ?? 'sem referência'}\``);
  lines.push('', '## Contrato', '', `Schema: \`${report.schemaVersion}\``, '', 'O Markdown é uma projeção humana. `ACCEPTANCE.json` é a fonte de verdade.');
  return lines.join('\n');
}

// Spec 007 B3: hidden criteria and canaries run on a claimed accept only.
async function hiddenPart(root, issue, options, gaps) {
  if (!options.issue) return [];
  const hidden = (await hiddenEvidence(root, issue, options)).map((result) => ({ issueId: issue.id, ...result }));
  if (hidden.length) gaps.push(...hiddenGaps(issue.id, hidden, await releasedFindings(root, issue.id)));
  return hidden;
}

async function evaluateIssue(root, issue, input, options, context) {
  const tier = tierOf(issue, context);
  const structural = relaxForTier(structuralGaps(issue, input), tier);
  // A trivial issue owes neither criteria nor board ritual (spec 005).
  const upcoming = options.issue && tier !== 'trivial' ? upcomingGaps(issue, input, structural) : [];
  const gaps = [...structural, ...upcoming, ...(await tierGaps(root, issue, context, options))];
  // A claimed accept that already fails on structure is answered with every
  // gap at once, without running the criteria commands: they would run again
  // on the accept after the fix, and a suite run costs minutes.
  const blocked = Boolean(options.issue) && gaps.some((item) => ['blocker', 'high'].includes(item.severity));
  const evidence = blocked ? [] : (await criterionEvidence(root, issue, options)).map((result) => ({ issueId: issue.id, ...result }));
  const hidden = blocked ? [] : await hiddenPart(root, issue, options, gaps);
  for (const result of evidence) {
    if (!result.ok) gaps.push(gap('acceptance-unverified', 'blocker', issue.id, `Critério marcado sem evidência executável: ${result.criterionId}.`, { criterionId: result.criterionId, status: result.status, commandRef: result.commandRef }));
  }
  // Spec 007, B2: diff mutants, only once nothing else blocks the claimed accept.
  const mutation = await mutationStep(root, issue, tier, context.diff, options, gaps);
  return { gaps: [...gaps, ...(mutation?.gaps ?? [])], evidence: [...evidence, ...hidden], mutation: mutation?.report };
}

async function evaluateIssues(root, input, options) {
  const results = [];
  const context = await tierContext(root, options);
  for (const issue of input.issues) results.push(await evaluateIssue(root, issue, input, options, context));
  return results;
}

function buildAcceptReport(input, gaps, evidence) {
  const checked = input.issues.flatMap((issue) => issue.acceptanceCriteria).filter((criterion) => criterion.checked).length;
  const verified = evidence.filter((item) => item.status === 'verified').length;
  const declared = evidence.filter((item) => item.status === 'declared').length;
  return {
    schemaVersion: TRACE_SCHEMA_VERSION, capability: 'accept', configured: true, status: statusFromGaps(gaps),
    provider: input.provider, repository: input.repository, baseSha: input.baseSha, headSha: input.headSha,
    summary: { issueCount: input.issues.length, checkedCriteria: checked, verifiedCriteria: verified, declaredCriteria: declared, gapCount: gaps.length },
    gaps, evidence
  };
}

async function writeAcceptReport(root, report, options) {
  await writeJsonReport(root, options.jsonFile ?? 'ACCEPTANCE.json', report);
  await writeMarkdownReport(root, options.markdownFile ?? 'ACCEPTANCE.md', renderMarkdown(report));
}

// With `issue`, the gate evaluates only that issue (the `next` of a flow is
// per issue); without it, every issue in the trace-input, as before.
function scopeToIssue(input, issueId) {
  if (!issueId) return input;
  const issues = input.issues.filter((item) => item.id === issueId);
  if (!issues.length) throw new Error(`Issue não encontrada no trace-input: ${issueId}`);
  return { ...input, issues };
}

// Criteria usually cite the same command (`test`): without a memo each one
// re-ran it. A caller's memo (receipt, check) is kept; otherwise the
// invocation gets its own, so one accept runs each command at most once.
export async function accept(root, options = {}) {
  const loaded = await loadTraceInput(root, options);
  if (!loaded) return { schemaVersion: TRACE_SCHEMA_VERSION, capability: 'accept', configured: false, status: 'skipped', summary: { reason: 'trace-input-not-found' }, gaps: [], evidence: [] };
  const input = scopeToIssue(loaded, options.issue);
  const results = await evaluateIssues(root, input, { ...options, memo: options.memo ?? new Map() });
  const mutation = results.find((item) => item.mutation)?.mutation;
  const report = { ...buildAcceptReport(input, results.flatMap((item) => item.gaps), results.flatMap((item) => item.evidence)), ...(mutation ? { mutation } : {}) };
  if (options.write !== false) await writeAcceptReport(root, report, options);
  return report;
}
