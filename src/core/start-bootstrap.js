import { TRACE_SCHEMA_VERSION } from './trace-input.js';

// `start` without a trace input, or for an issue it does not list, used to
// throw a bare error. In the k=5 eval the agent then spent 3–8 calls before a
// start passed: it probed inspect/plan, created specs and work items the gate
// never reads, and finally wrote the trace input by guessing its shape. Now
// the error says what to write. Placeholders (`<...>`) fail the DoR until
// replaced (start.js), so an unfilled template never passes as ready.

export const PLACEHOLDER = /^<.*>$/;

/** An issue entry in the shape the DoR reads; every `<...>` must be replaced. */
export function issueTemplate(id) {
  return {
    id, title: '<título da tarefa>', state: 'open', column: 'Ready', labels: ['<feat|fix|chore>'],
    requirementIds: [], files: ['<arquivos que a issue muda, inclusive testes existentes a atualizar>'],
    acceptanceCriteria: [{ id: 'CA-1', text: '<critério verificável>', checked: false, testCommandRef: '<comando do catálogo: nano_inspect commands>' }]
  };
}

const traceTemplate = (id) => ({
  schemaVersion: TRACE_SCHEMA_VERSION, requirements: [], milestones: [], issues: [issueTemplate(id)],
  workflow: { sequence: ['Backlog', 'Ready', 'Doing', 'Done'], doingStates: ['doing'] }
});

const HINT = 'troque cada <...> pelo que a tarefa pede; spec e work item não são exigidos pelo start';

/**
 * Operational error (exit 2, not a failed gate) that carries the fix. A
 * missing file gets the whole template; a missing issue gets the ids already
 * listed (copy the shape of one) — kept short, a typo retry repeats it.
 */
export function missingIssueError(kind, id, file, knownIds = []) {
  if (kind === 'issue-missing') {
    const known = knownIds.length ? ` Issues no arquivo: ${knownIds.slice(0, 10).join(', ')}${knownIds.length > 10 ? '…' : ''}.` : '';
    return new Error(`${id}: a issue não está em ${file}; acrescente-a em issues, no formato das existentes, e rode o start de novo.${known}`);
  }
  return new Error(`${id}: sem ${file}; crie o arquivo com o template e rode o start de novo. ${HINT}. Template: ${JSON.stringify(traceTemplate(id))}`);
}

// Placeholders the agent left are its to fill; a missing criterion (the oracle) stays human.
export const AGENT_FIXES_DOR = new Set(['placeholder']);
// Said once per task beside the coding step (the emitted defaults sit at the CA-22
// size budget): less code written is less output and less context re-read later.
export const CRAFT = 'código enxuto: o mínimo que resolve a issue, uma responsabilidade por função, reuso antes de criar, abstração só com segunda implementação real (SOLID sem especulação)';
