import { loadTraceInput, TRACE_SCHEMA_VERSION } from './trace-input.js';
import { writeJsonReport, writeMarkdownReport, statusFromGaps } from './report.js';

const gap = (kind, severity, entityId, message, evidence = {}) => ({ kind, severity, entityId, message, evidence });
const lower = (value) => String(value ?? '').toLowerCase();

function historyColumns(issue) {
  return issue.columnHistory.map((event) => typeof event === 'string' ? event : event?.column ?? event?.to ?? event?.state).filter(Boolean);
}

function transitionGaps(issue, sequence) {
  if (!sequence.length) return [];
  const index = new Map(sequence.map((column, position) => [lower(column), position]));
  const columns = historyColumns(issue);
  const gaps = [];
  for (let current = 1; current < columns.length; current += 1) {
    const previousIndex = index.get(lower(columns[current - 1]));
    const currentIndex = index.get(lower(columns[current]));
    if (previousIndex === undefined || currentIndex === undefined) continue;
    if (currentIndex > previousIndex + 1) gaps.push(gap('workflow-inconsistent', 'high', issue.id, `Transição pulou etapas: ${columns[current - 1]} → ${columns[current]}.`, { from: columns[current - 1], to: columns[current] }));
  }
  return gaps;
}

function requirementGaps(input) {
  const known = new Set(input.requirements.map((requirement) => requirement.id));
  const covered = new Set(input.issues.flatMap((issue) => issue.requirementIds.filter((id) => known.has(id))));
  const gaps = input.requirements
    .filter((requirement) => !covered.has(requirement.id))
    .map((requirement) => gap('requirement-without-issue', 'high', requirement.id, 'Requisito sem issue rastreável.'));
  return { gaps, covered };
}

function issueGaps(input) {
  const requirementIds = new Set(input.requirements.map((requirement) => requirement.id));
  const milestoneIds = new Set(input.milestones.map((milestone) => milestone.id));
  const allowedColumns = new Set(input.workflow.sequence.map(lower));
  const gaps = [];
  for (const issue of input.issues) {
    if (!issue.requirementIds.length) gaps.push(gap('issue-orphan', 'high', issue.id, 'Issue não rastreia nenhum requisito.'));
    const unknown = issue.requirementIds.filter((id) => !requirementIds.has(id));
    if (unknown.length) gaps.push(gap('issue-out-of-scope', 'high', issue.id, 'Issue referencia requisito inexistente.', { requirementIds: unknown }));
    if (!issue.milestone) gaps.push(gap('issue-without-milestone', 'medium', issue.id, 'Issue sem milestone.'));
    if (issue.milestone && milestoneIds.size && !milestoneIds.has(String(issue.milestone))) gaps.push(gap('issue-invalid-milestone', 'high', issue.id, 'Issue referencia milestone inexistente.', { milestone: issue.milestone }));
    const missingLabels = input.workflow.requiredLabels.filter((label) => !issue.labels.includes(label));
    if (missingLabels.length) gaps.push(gap('required-label-missing', 'high', issue.id, 'Issue sem labels obrigatórias.', { labels: missingLabels }));
    if (issue.column && allowedColumns.size && !allowedColumns.has(lower(issue.column))) gaps.push(gap('invalid-column', 'high', issue.id, 'Issue em coluna fora do workflow configurado.', { column: issue.column }));
    gaps.push(...transitionGaps(issue, input.workflow.sequence));
  }
  return gaps;
}

function milestoneGaps(input) {
  const byMilestone = new Map();
  for (const issue of input.issues) {
    if (!issue.milestone) continue;
    const id = String(issue.milestone);
    if (!byMilestone.has(id)) byMilestone.set(id, []);
    byMilestone.get(id).push(issue);
  }
  const gaps = [];
  for (const milestone of input.milestones) {
    const issues = byMilestone.get(milestone.id) ?? [];
    const expected = milestone.issueIds.length ? milestone.issueIds : issues.map((issue) => issue.id);
    const missing = expected.filter((id) => !issues.some((issue) => issue.id === id));
    if (missing.length) gaps.push(gap('milestone-missing-issues', 'high', milestone.id, 'Milestone referencia issues ausentes do input.', { issueIds: missing }));
    const completed = issues.filter((issue) => input.workflow.doneStates.includes(lower(issue.state)) || input.workflow.doneStates.includes(lower(issue.column))).length;
    if (milestone.state === 'closed' && completed < issues.length) gaps.push(gap('milestone-incomplete', 'blocker', milestone.id, 'Milestone fechada com issues não concluídas.', { completed, total: issues.length }));
  }
  return gaps;
}

function renderMarkdown(report) {
  const lines = ['# TRACE — Rastreabilidade', '', `Status: **${report.status}**`, `Cobertura: **${report.summary.coveragePercent}%** (${report.summary.coveredRequirements}/${report.summary.requirementCount} requisitos)`, `Issues: **${report.summary.issueCount}**`, `Gaps: **${report.summary.gapCount}**`, '', '## Gaps'];
  if (!report.gaps.length) lines.push('', '- Nenhum gap determinístico encontrado.');
  for (const item of report.gaps) lines.push('', `- **${item.severity.toUpperCase()} · ${item.kind} · ${item.entityId}** — ${item.message}`);
  lines.push('', '## Contrato', '', `Schema: \`${report.schemaVersion}\``, '', 'O Markdown é uma projeção humana. `TRACE.json` é a fonte de verdade.');
  return lines.join('\n');
}

function buildTraceReport(input) {
  const requirements = requirementGaps(input);
  const gaps = [...requirements.gaps, ...issueGaps(input), ...milestoneGaps(input)];
  const requirementCount = input.requirements.length;
  const coveredRequirements = requirements.covered.size;
  return {
    schemaVersion: TRACE_SCHEMA_VERSION, capability: 'trace', configured: true, status: statusFromGaps(gaps),
    provider: input.provider, repository: input.repository, baseSha: input.baseSha, headSha: input.headSha,
    summary: { requirementCount, coveredRequirements, coveragePercent: requirementCount ? Math.round((coveredRequirements / requirementCount) * 100) : 100, milestoneCount: input.milestones.length, issueCount: input.issues.length, gapCount: gaps.length },
    gaps
  };
}

async function writeTraceReport(root, report, options) {
  await writeJsonReport(root, options.jsonFile ?? 'TRACE.json', report);
  await writeMarkdownReport(root, options.markdownFile ?? 'TRACE.md', renderMarkdown(report));
}

export async function trace(root, options = {}) {
  const input = await loadTraceInput(root, options);
  if (!input) return { schemaVersion: TRACE_SCHEMA_VERSION, capability: 'trace', configured: false, status: 'skipped', summary: { reason: 'trace-input-not-found' }, gaps: [] };
  const report = buildTraceReport(input);
  if (options.write !== false) await writeTraceReport(root, report, options);
  return report;
}
