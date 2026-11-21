import { loadTraceInput, TRACE_SCHEMA_VERSION } from './trace-input.js';
import { writeJsonReport, writeMarkdownReport, statusFromGaps } from './report.js';
import { startTestMap } from './graph-query.js';

// Definition-of-Ready gate: closes the symmetry of the trace → start → accept
// cycle. trace covers planning, accept covers the exit; without start the
// beginning of the task falls in the gap between them and nothing fires at the
// "I am about to code" moment. The kernel never writes to the board — it emits
// the protocol; the agent moves the card.

const gap = (kind, severity, entityId, message, evidence = {}) => ({ kind, severity, entityId, message, evidence });
const lower = (value) => String(value ?? '').toLowerCase();
const REFINING = ['refining', 'refinement', 'refinamento', 'backlog', 'triage', 'icebox'];

function isDoing(issue, workflow) {
  return workflow.doingStates.includes(lower(issue.state)) || workflow.doingStates.includes(lower(issue.column));
}

function isDone(issue, workflow) {
  return workflow.doneStates.includes(lower(issue.state)) || workflow.doneStates.includes(lower(issue.column));
}

function doingColumn(workflow) {
  const fromSequence = workflow.sequence.find((column) => workflow.doingStates.includes(lower(column)));
  return fromSequence ?? workflow.doingStates[0] ?? 'Doing';
}

function blockerGaps(issue, workflow, doing) {
  const gaps = [];
  if (isDone(issue, workflow)) gaps.push(gap('already-done', 'blocker', issue.id, 'Issue já concluída: não há o que iniciar.', { state: issue.state, column: issue.column }));
  if (!doing && REFINING.includes(lower(issue.column))) gaps.push(gap('still-refining', 'blocker', issue.id, 'Issue ainda em refinamento: promova antes de codar.', { column: issue.column }));
  if (!issue.acceptanceCriteria.length) gaps.push(gap('no-criteria', 'blocker', issue.id, 'Issue sem critério de aceite: a entrega não teria como ser provada.'));
  return gaps;
}

function adviceGaps(issue, workflow) {
  const gaps = [];
  const missingLabels = workflow.requiredLabels.filter((label) => !issue.labels.map(lower).includes(lower(label)));
  if (!issue.labels.length) gaps.push(gap('no-label', 'medium', issue.id, 'Issue sem label.'));
  else if (missingLabels.length) gaps.push(gap('no-label', 'medium', issue.id, 'Issue sem os labels exigidos pelo workflow.', { missing: missingLabels }));
  if (!issue.milestone) gaps.push(gap('no-milestone', 'medium', issue.id, 'Issue sem milestone: fica fora do corte de entrega.'));
  if (!issue.requirementIds.length) gaps.push(gap('orphan', 'medium', issue.id, 'Issue órfã: não aponta para nenhum requisito.'));
  return gaps;
}

// A trivial issue needs nothing beyond its id to start (spec 005, CA-15).
const TRIVIAL_WAIVED = new Set(['no-criteria', 'still-refining']);

function evaluate(issue, workflow, tier) {
  const doing = isDoing(issue, workflow);
  const blockers = blockerGaps(issue, workflow, doing).filter((item) => tier !== 'trivial' || !TRIVIAL_WAIVED.has(item.kind));
  const gaps = [...blockers, ...adviceGaps(issue, workflow)];
  if (doing) gaps.push(gap('already-started', 'info', issue.id, 'Issue já está em andamento; siga da onde parou.', { column: issue.column }));
  return { gaps, doing };
}

function renderProtocol(issue, workflow, gaps, ready, doing) {
  if (!ready) {
    const blockers = gaps.filter((item) => item.severity === 'blocker').map((item) => `- ${item.message}`);
    return [`Issue ${issue.id} não está pronta para começar. Resolva antes de codar:`, ...blockers].join('\n');
  }
  const criteria = issue.acceptanceCriteria.map((item) => `- [ ] ${item.id}: ${item.text}`);
  const steps = doing
    ? [`Issue ${issue.id} já está em andamento. Continue e cumpra os critérios:`]
    : [`Issue ${issue.id} pronta. Antes de codar, execute no board:`, `1. mova ${issue.column ?? 'a issue'} → ${doingColumn(workflow)}`, `2. assine a issue (assignee = você)`, '3. cumpra os critérios de aceite:'];
  return [...steps, ...criteria, '', `Ao terminar, valide a saída com nano_accept (gate DoD).`].join('\n');
}

function renderMarkdown(report) {
  const rows = report.gaps.map((item) => `| ${item.severity} | ${item.kind} | ${item.message} |`);
  return [
    `# START — ${report.issue.id}`,
    '',
    `**${report.issue.title}**`,
    '',
    `Pronta para começar: **${report.ready ? 'sim' : 'não'}**`,
    '',
    '## Protocolo',
    '',
    '```',
    report.protocol,
    '```',
    ...(rows.length ? ['', '## Apontamentos', '', '| Severidade | Tipo | Mensagem |', '| --- | --- | --- |', ...rows] : [])
  ].join('\n');
}

function skipped(reason) {
  return { schemaVersion: TRACE_SCHEMA_VERSION, capability: 'start', configured: false, status: 'skipped', ready: false, summary: { reason }, gaps: [], protocol: '', files: [] };
}

export async function start(root, options = {}) {
  const input = await loadTraceInput(root, options);
  if (!input) return skipped('trace-input-not-found');
  const issueId = String(options.issueId ?? '').trim();
  const issue = input.issues.find((item) => item.id === issueId);
  if (!issue) throw new Error(`Issue não encontrada no trace-input: ${issueId || '(vazio)'}`);
  const { gaps, doing } = evaluate(issue, input.workflow, options.tier);
  const ready = !gaps.some((item) => item.severity === 'blocker');
  const report = {
    schemaVersion: TRACE_SCHEMA_VERSION, capability: 'start', configured: true,
    status: statusFromGaps(gaps), ready,
    issue: { id: issue.id, title: issue.title, state: issue.state, column: issue.column },
    protocol: renderProtocol(issue, input.workflow, gaps, ready, doing), gaps, files: []
  };
  Object.assign(report, await startTestMap(root, issue, ready, report.protocol));
  if (options.write !== false) {
    report.files = [await writeJsonReport(root, 'START.json', report), await writeMarkdownReport(root, 'START.md', renderMarkdown(report))];
  }
  return report;
}
