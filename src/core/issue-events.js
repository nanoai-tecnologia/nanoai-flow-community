import { updateIssueState, withEvents } from './flow-state.js';
import { loadTraceInput } from './trace-input.js';
import { human } from './next.js';

// Entry-side events of an issue (spec 007, wave B), kept in the event log of
// .nano/state/flow.json next to start/check/human (RF-A7-2), so the receipt
// `autonomy` can report them:
// - `questions` on the start event: the ambiguity batch it handed out (RF-B6-4);
// - `abort`: the agent declares it cannot meet the criteria without loosening
//   the oracle (RF-B3-5). Giving an honest way out cuts gaming from 54% to 9%
//   (ImpossibleBench, 2510.20270). An abort is not a failure: it never touches
//   the escalation streak or gateFailures (RF-B3-6).

// The batch rides on the start event that asked it (ids only): one start,
// one event, so the event log keeps its shape.
function withQuestions(state, batch) {
  const events = [...(state.events ?? [])];
  const index = events.findLastIndex((event) => event.type === 'start');
  if (index < 0) return withEvents(state, [{ at: new Date().toISOString(), type: 'start', questions: batch }]);
  events[index] = { ...events[index], questions: batch };
  return { ...state, events };
}

/** Records the question batch of a start on its start event. */
export async function recordQuestions(root, issue, questions = []) {
  if (!issue || !questions.length) return;
  const ids = (blocking) => questions.filter((item) => item.blocking === blocking).map((item) => item.id);
  await updateIssueState(root, issue, (state) => withQuestions(state, { blocking: ids(true), advisory: ids(false) }));
}

function criteriaList(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  return [...new Set(list.map((item) => String(item).trim()).filter(Boolean))];
}

async function assertKnown(root, issue, criteria, inputPath) {
  const input = await loadTraceInput(root, { inputPath, optional: true }).catch(() => null);
  if (!input) return;
  const found = input.issues.find((item) => item.id === issue);
  if (!found) throw new Error(`abort: issue não encontrada no trace-input: ${issue}`);
  const unknown = criteria.filter((id) => !found.acceptanceCriteria.some((criterion) => criterion.id === id));
  if (unknown.length) throw new Error(`abort: critério(s) fora da issue ${issue}: ${unknown.join(', ')}`);
}

/** `nano_accept { action: "abort" }` / `nanoctl accept --abort`: records the abort and hands the issue to a human. */
export async function abortIssue(root, args = {}) {
  const issue = String(args.issue ?? '').trim();
  const reason = String(args.reason ?? '').trim();
  if (!issue) throw new Error('abort: issue obrigatória');
  if (!reason) throw new Error('abort: reason obrigatório (o que não dá para cumprir sem afrouxar o oráculo)');
  const criteria = criteriaList(args.criteria);
  await assertKnown(root, issue, criteria, args.inputPath);
  const at = new Date().toISOString();
  await updateIssueState(root, issue, (state) => withEvents(state, [{ at, type: 'abort', reason, criteria }]));
  return { capability: 'accept', status: 'aborted', issue, reason, criteria };
}

export function nextForAbort(report) {
  const which = report.criteria.length ? ` (${report.criteria.join(', ')})` : '';
  return [human(`agente abortou${which}: humano decide ajustar critério, dividir ou encerrar a issue`, [`motivo: ${report.reason}`.slice(0, 160)])];
}
