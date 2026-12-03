import path from 'node:path';
import { readText, exists } from './fs.js';
import { resolveProjectPathSafe } from './path-sandbox.js';
import { adaptProviderInput } from './provider-input-adapters.js';

export const TRACE_SCHEMA_VERSION = '1.0';
const DEFAULT_INPUTS = ['.nano/trace-input.json', 'trace-input.json'];

const array = (value) => (Array.isArray(value) ? value : []);
const textId = (value, fallback) => String(value ?? fallback ?? '').trim();

// Spec 008 (09-2): strip hidden text an injected issue/PR could carry — HTML
// comments plus zero-width and bidi control characters — from the prose the
// agent reads, so an instruction smuggled in an invisible comment carries no
// authority. Applied to the title, the criteria and the requirement text; ids
// and structural fields are left untouched.
const HIDDEN_TEXT = /<!--[\s\S]*?-->|[​-‏‪-‮⁠-⁤﻿]/g;
const visible = (value, fallback) => textId(value, fallback).replace(HIDDEN_TEXT, '').replace(/[ \t]{2,}/g, ' ').trim();

function requireArray(value, name) {
  if (!Array.isArray(value)) throw new Error(`trace-input inválido: ${name} deve ser array`);
}

function validateRawInput(raw) {
  requireArray(raw.requirements ?? raw.prd?.requirements, 'requirements');
  requireArray(raw.issues, 'issues');
  if (raw.milestones !== undefined) requireArray(raw.milestones, 'milestones');
  if (raw.workflow !== undefined && (!raw.workflow || typeof raw.workflow !== 'object' || Array.isArray(raw.workflow))) throw new Error('trace-input inválido: workflow deve ser objeto');
}

function assertUnique(items, name) {
  const ids = items.map((item) => item.id).filter(Boolean);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) throw new Error(`trace-input inválido: ${name} duplicado: ${duplicate}`);
}

function normalizeCriterion(value, index) {
  if (typeof value === 'string') {
    const checked = /^\s*-\s*\[[xX]\]/.test(value);
    return { id: `CA-${index + 1}`, text: value.replace(/^\s*-\s*\[[ xX]\]\s*/, ''), checked, testCommandRef: null };
  }
  return {
    id: textId(value?.id, `CA-${index + 1}`),
    text: visible(value?.text ?? value?.title ?? value?.description, `Critério ${index + 1}`),
    checked: Boolean(value?.checked ?? value?.done ?? value?.completed),
    testCommandRef: value?.testCommandRef ?? value?.test_command_ref ?? value?.testRef ?? null,
    // Spec 007 B3: verified by project-owned hidden files; a canary must fail.
    ...(value?.hidden === true ? { hidden: true } : {}),
    ...(value?.canary === true ? { canary: true } : {})
  };
}

// Spec 007 RF-B6-3: answers to the start questions, `{ id: text }` or `[{ id, answer }]`.
function normalizeAnswers(value) {
  const pairs = Array.isArray(value) ? value.map((item) => [item?.id, item?.answer ?? item?.text]) : Object.entries(value ?? {});
  return Object.fromEntries(pairs.map(([id, text]) => [String(id ?? '').trim(), String(text ?? '').trim()]).filter(([id, text]) => id && text));
}

function normalizeChangeRequest(value, index) {
  return {
    id: textId(value?.id, `CR-${index + 1}`), state: textId(value?.state, 'open').toLowerCase(),
    sourceBranch: value?.sourceBranch ?? null, targetBranch: value?.targetBranch ?? null,
    commits: array(value?.commits), files: array(value?.files)
  };
}

function normalizeIssue(value, index) {
  return {
    id: textId(value?.id, `ISSUE-${index + 1}`), title: visible(value?.title ?? value?.titulo, `Issue ${index + 1}`),
    state: textId(value?.state ?? value?.estado, 'open').toLowerCase(), column: value?.column ?? null,
    milestone: value?.milestone ?? null, requirementIds: array(value?.requirementIds).map(String),
    labels: array(value?.labels).map(String), assignees: array(value?.assignees).map(String),
    columnHistory: array(value?.columnHistory), changeRequests: array(value?.changeRequests).map(normalizeChangeRequest),
    acceptanceCriteria: array(value?.acceptanceCriteria).map(normalizeCriterion),
    started: Boolean(value?.started), closedAt: value?.closedAt ?? null, files: array(value?.files).map(String),
    tier: value?.tier ?? null, answers: normalizeAnswers(value?.answers),
    // Spec 007 C2: a subtask names its parent, sibling dependencies and criteria refs.
    ...(value?.parent ? { parent: String(value.parent) } : {}),
    ...(Array.isArray(value?.dependsOn) ? { dependsOn: value.dependsOn.map(String) } : {}),
    ...(Array.isArray(value?.acceptance) ? { acceptance: value.acceptance.map(String) } : {}),
    ...evolutionFields(value)
  };
}

// Spec 007 RF-C1-10: an evolution issue keeps its evidence and prediction for the DoR.
function evolutionFields(value) {
  const keys = ['type', 'scope', 'evidence', 'prediction'].filter((key) => value?.[key] !== undefined && value[key] !== null);
  return Object.fromEntries(keys.map((key) => [key, value[key]]));
}

function normalizeRequirement(value, index) {
  if (typeof value === 'string') return { id: `REQ-${index + 1}`, text: value, epic: null };
  return { id: textId(value?.id, `REQ-${index + 1}`), text: visible(value?.text ?? value?.title ?? value?.titulo, `Requisito ${index + 1}`), epic: value?.epic ?? null };
}

function normalizeMilestone(value, index) {
  return {
    id: textId(value?.id ?? value?.iid ?? value?.number, `M${index + 1}`),
    title: textId(value?.title ?? value?.titulo, `Milestone ${index + 1}`),
    state: textId(value?.state ?? value?.estado, 'open').toLowerCase(),
    issueIds: array(value?.issueIds ?? value?.issue_ids ?? value?.issues).map(String)
  };
}

function normalizeWorkflow(raw = {}) {
  return {
    sequence: array(raw.sequence).map(String), requiredLabels: array(raw.requiredLabels ?? raw.required_labels).map(String),
    doneStates: array(raw.doneStates ?? raw.done_states ?? ['done', 'closed', 'merged']).map((value) => String(value).toLowerCase()),
    doingStates: array(raw.doingStates ?? raw.doing_states ?? ['doing', 'in progress', 'in_progress']).map((value) => String(value).toLowerCase()),
    branchPattern: raw.branchPattern ?? raw.branch_pattern ?? '^(feat|fix|chore|hotfix|release)/'
  };
}

function validateNormalized(input) {
  assertUnique(input.requirements, 'requirement id');
  assertUnique(input.milestones, 'milestone id');
  assertUnique(input.issues, 'issue id');
  for (const issue of input.issues) {
    assertUnique(issue.changeRequests, `change request id na issue ${issue.id}`);
    assertUnique(issue.acceptanceCriteria, `critério id na issue ${issue.id}`);
  }
}

export function normalizeTraceInput(raw = {}) {
  validateRawInput(raw);
  const adapted = adaptProviderInput(raw);
  const workflow = { ...(adapted.workflow ?? {}), sequence: adapted.workflow?.sequence ?? adapted.boardColumns ?? adapted.board_columns };
  const input = {
    schemaVersion: textId(adapted.schemaVersion ?? adapted.schema_version, TRACE_SCHEMA_VERSION),
    provider: textId(adapted.provider, 'local'), repository: adapted.repository ?? {},
    baseSha: adapted.baseSha ?? adapted.base_sha ?? null, headSha: adapted.headSha ?? adapted.head_sha ?? null,
    requirements: array(adapted.requirements ?? adapted.prd?.requirements).map(normalizeRequirement),
    milestones: array(adapted.milestones).map(normalizeMilestone), issues: array(adapted.issues).map(normalizeIssue),
    workflow: normalizeWorkflow(workflow), generatedAt: adapted.generatedAt ?? adapted.generated_at ?? null
  };
  if (!input.schemaVersion.startsWith('1.')) throw new Error(`trace-input schemaVersion não suportado: ${input.schemaVersion}`);
  validateNormalized(input);
  return input;
}

export async function findTraceInput(root, explicitPath) {
  const candidates = explicitPath ? [explicitPath] : DEFAULT_INPUTS;
  for (const candidate of candidates) {
    const file = await resolveProjectPathSafe(root, candidate);
    if (await exists(file)) return file;
  }
  return null;
}

export async function loadTraceInput(root, options = {}) {
  if (options.input && typeof options.input === 'object') return normalizeTraceInput(options.input);
  const file = await findTraceInput(root, options.inputPath);
  if (!file) {
    if (options.optional) return null;
    throw new Error(`trace-input.json não encontrado. Use --input <arquivo> ou crie ${path.join('.nano', 'trace-input.json')}.`);
  }
  return normalizeTraceInput(JSON.parse(await readText(file)));
}
