import path from 'node:path';
import { TRACE_SCHEMA_VERSION } from './trace-input.js';

// `start` without a trace input, or for an issue it does not list, used to
// throw a bare error. In the k=5 eval the agent then spent 3–8 calls before a
// start passed: it probed inspect/plan, created specs and work items the gate
// never reads, and finally wrote `.nano/trace-input.json` by guessing its
// shape. Now start answers with the exact file to write — the issue in the
// shape the DoR accepts — so one write and one start replace the detour.

const FILE = path.join('.nano', 'trace-input.json');

/** An issue entry the DoR accepts; the agent fills title and criteria from the task. */
export function issueTemplate(id) {
  return {
    id, title: '<título da tarefa>', state: 'open', column: 'Ready', labels: ['<feat|fix|chore>'],
    requirementIds: [], files: ['<arquivos que a issue muda, inclusive testes existentes a atualizar>'],
    acceptanceCriteria: [{ id: 'CA-1', text: '<critério verificável>', checked: false, testCommandRef: 'test' }]
  };
}

const traceTemplate = (id) => ({
  schemaVersion: TRACE_SCHEMA_VERSION, requirements: [], milestones: [], issues: [issueTemplate(id)],
  workflow: { sequence: ['Backlog', 'Ready', 'Doing', 'Done'], doingStates: ['doing'] }
});

const MESSAGES = {
  'trace-input-missing': `sem ${FILE}: crie o arquivo com o template abaixo e rode o start de novo`,
  'issue-missing': `a issue não está em ${FILE}: acrescente a entrada do template em issues e rode o start de novo`
};

/**
 * Operational error (exit 2, not a failed gate) that carries the fix: the file
 * to write, as JSON the agent fills from the task.
 */
export function missingIssueError(kind, id) {
  const template = kind === 'trace-input-missing' ? traceTemplate(id) : issueTemplate(id);
  const hint = 'preencha título, files e critérios a partir da tarefa; spec e work item não são exigidos pelo start';
  return new Error(`${id}: ${MESSAGES[kind]}. ${hint}. Template: ${JSON.stringify(template)}`);
}
