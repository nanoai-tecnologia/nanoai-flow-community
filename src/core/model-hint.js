// Model hint per phase (spec 007, RF-B8-4..RF-B8-6). Each `next` step says
// whether its phase asks for a `capable` model (spec, plan, diagnosis,
// ambiguity, a failure that keeps coming back) or an `efficient` one
// (mechanical implementation, reruns, board updates, receipts). It is advisory
// text for the host, provider-neutral by construction: a value other than the
// two hints falls back to the default, so it never names a model or vendor.

export const HINTS = ['capable', 'efficient'];

export const MODEL_HINT_DEFAULTS = {
  spec: 'capable',
  plan: 'capable',
  diagnosis: 'capable',
  ambiguity: 'capable',
  repeated_failure: 'capable',
  implement: 'efficient',
  rerun: 'efficient',
  board: 'efficient',
  receipt: 'efficient'
};

/** Ceremony `model_hints` merged over the defaults; unknown phases and values are dropped. */
export function normalizeModelHints(raw) {
  const hints = { ...MODEL_HINT_DEFAULTS };
  if (!raw || typeof raw !== 'object') return hints;
  for (const phase of Object.keys(MODEL_HINT_DEFAULTS)) if (HINTS.includes(raw[phase])) hints[phase] = raw[phase];
  return hints;
}

// Phase of a step its builder did not tag: by the tool it calls.
const TOOL_PHASE = { nano_start: 'board', nano_run_check: 'rerun', nano_accept: 'rerun', nano_generate_receipt: 'receipt', nano_rank_candidates: 'implement' };

export function phaseOf(step) {
  if (step.phase) return step.phase;
  if (step.tool === null) return 'ambiguity';
  return TOOL_PHASE[step.tool] ?? 'implement';
}

export function hintFor(step, hints = MODEL_HINT_DEFAULTS) {
  return hints[phaseOf(step)] ?? MODEL_HINT_DEFAULTS.implement;
}
