import { loadTraceInput, TRACE_SCHEMA_VERSION } from './trace-input.js';
import { writeJsonReport, writeMarkdownReport, statusFromGaps } from './report.js';
import { startTestMap } from './graph-query.js';
import { loadGraph } from './graph.js';
import { ambiguityQuestions, ambiguityGap } from './ambiguity.js';
import { seedContext } from './seed-context.js';
import { evolutionGaps } from './evolution-proposals.js';
import { inProgress } from './workflow-progress.js';
import { missingIssueError, PLACEHOLDER } from './start-bootstrap.js';

// Definition-of-Ready gate: closes the symmetry of the trace → start → accept
// cycle. trace covers planning, accept covers the exit; without start the
// beginning of the task falls in the gap between them and nothing fires at the
// "I am about to code" moment. The kernel never writes to the board — it emits
// the protocol; the agent moves the card.

const gap = (kind, severity, entityId, message, evidence = {}) => ({ kind, severity, entityId, message, evidence });
const lower = (value) => String(value ?? '').toLowerCase();
const REFINING = ['refining', 'refinement', 'refinamento', 'backlog', 'triage', 'icebox'];

function isDoing(issue, workflow) {
  return inProgress(workflow, issue.state) || inProgress(workflow, issue.column);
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
  const placeholders = placeholderFields(issue);
  if (placeholders.length) gaps.push(gap('placeholder', 'blocker', issue.id, `Issue com campos do template por preencher: ${placeholders.join(', ')}.`, { fields: placeholders }));
  return gaps;
}

// `<...>` left from the template (start-bootstrap.js): not a real issue yet.
function placeholderFields(issue) {
  const values = [['title', issue.title], ...issue.labels.map((label) => ['labels', label]), ...(issue.files ?? []).map((file) => ['files', file])];
  for (const criterion of issue.acceptanceCriteria) values.push([`${criterion.id}.text`, criterion.text], [`${criterion.id}.testCommandRef`, criterion.testCommandRef]);
  return [...new Set(values.filter(([, value]) => PLACEHOLDER.test(String(value ?? '').trim())).map(([name]) => name))];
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
  // A hidden criterion is verified at accept; its text stays out of the protocol (RF-B3-2).
  const criteria = issue.acceptanceCriteria.map((item) => `- [ ] ${item.id}: ${item.hidden ? '(critério oculto: verificado no nano_accept)' : item.text}`);
  const steps = doing
    ? [`Issue ${issue.id} já está em andamento. Continue e cumpra os critérios:`]
    : [`Issue ${issue.id} pronta. Antes de codar, execute no board:`, `1. mova ${issue.column ?? 'a issue'} → ${doingColumn(workflow)}`, `2. assine a issue (assignee = você)`, '3. cumpra os critérios de aceite:'];
  return [...steps, ...criteria, '', `Ao terminar, valide a saída com nano_accept (gate DoD).`].join('\n');
}

function questionLines(questions = []) {
  if (!questions.length) return [];
  return ['', '## Perguntas', '', ...questions.map((item) => `- ${item.blocking ? '**bloqueante** ' : ''}\`${item.id}\` ${item.question}`)];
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
    ...(rows.length ? ['', '## Apontamentos', '', '| Severidade | Tipo | Mensagem |', '| --- | --- | --- |', ...rows] : []),
    ...questionLines(report.questions)
  ].join('\n');
}

function skipped(reason) {
  return { schemaVersion: TRACE_SCHEMA_VERSION, capability: 'start', configured: false, status: 'skipped', ready: false, summary: { reason }, gaps: [], protocol: '', files: [] };
}

// DoR gaps plus the ambiguity batch (spec 007, RF-B6-1, RF-B6-2) and the evolution gaps (RF-C1-10).
async function readiness(root, issue, workflow, tier) {
  const { gaps, doing } = evaluate(issue, workflow, tier);
  // Spec 007 RF-C1-10: an evolution issue needs evidence and a prediction, in any tier.
  gaps.push(...evolutionGaps(issue));
  const asked = await ambiguityQuestions(root, issue, { tier });
  const ambiguous = ambiguityGap(issue.id, asked.questions);
  if (ambiguous) gaps.push(ambiguous);
  return { gaps, doing, asked, ready: !gaps.some((item) => item.severity === 'blocker') };
}

// One graph load serves the code→test map and the seed context (spec 007 B4).
async function withContext(root, issue, report) {
  const graph = await loadGraph(root).catch(() => undefined);
  return Object.assign(report, await startTestMap(root, issue, report.ready, report.protocol, { graph }), { seed: await seedContext(root, issue, { graph }) });
}

// `{ input, issue }`, or null for an optional caller without a trace input;
// otherwise the operational error that says what to write (start-bootstrap.js).
async function startIssue(root, options) {
  const issueId = String(options.issueId ?? '').trim();
  const input = await loadTraceInput(root, { ...options, optional: true });
  if (!input && options.optional) return null;
  if (!issueId) throw new Error('Issue não encontrada no trace-input: (vazio)');
  const file = options.inputPath ?? '.nano/trace-input.json';
  if (!input) throw missingIssueError('trace-input-missing', issueId, file);
  const issue = input.issues.find((item) => item.id === issueId);
  if (!issue) throw missingIssueError('issue-missing', issueId, file, input.issues.map((item) => item.id));
  return { input, issue };
}

export async function start(root, options = {}) {
  const found = await startIssue(root, options);
  if (!found) return skipped('trace-input-not-found');
  const { input, issue } = found;
  const { gaps, doing, asked, ready } = await readiness(root, issue, input.workflow, options.tier);
  const report = await withContext(root, issue, {
    schemaVersion: TRACE_SCHEMA_VERSION, capability: 'start', configured: true,
    status: statusFromGaps(gaps), ready,
    issue: { id: issue.id, title: issue.title, state: issue.state, column: issue.column },
    protocol: renderProtocol(issue, input.workflow, gaps, ready, doing), gaps, files: [],
    questions: asked.questions, ...(asked.answered.length ? { answered: asked.answered } : {})
  });
  if (options.write !== false) {
    report.files = [await writeJsonReport(root, 'START.json', report), await writeMarkdownReport(root, 'START.md', renderMarkdown(report))];
  }
  return report;
}
