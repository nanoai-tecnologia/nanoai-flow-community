// Structured next step (spec 005, RF-02..RF-06, RF-21..RF-24). A pure
// transition table: given the result of a flow tool and a context gathered by
// the caller (tier, verification proof, failure history, budget, permissions),
// it returns 0..3 steps `{ tool, args, cli, why, fix?, model_hint }`. The Nano Engine plans
// the flow deterministically; the model only executes `next[0]`.
// `tool: null` is a human action; an empty list means nothing left to do.

import { actionAutonomy, humanReason } from './planes.js';
import { normalizeModelHints, hintFor } from './model-hint.js';
import { earlyStop, repairStep, failurePhase } from './next-failure.js';

export { budgetState, WARN_PCT_DEFAULT } from './budget-state.js';

export const TIERS = ['trivial', 'standard', 'complex'];
const MAX_STEPS = 3;
const WHY_MAX = 120;

const flag = (value, text) => (value ? text : '');
const issueFlag = (args) => flag(args.issue, ` --issue ${args.issue}`);

const CLI = {
  nano_start: (args) => `nanoctl start ${args.issue ?? '<issue>'}${flag(args.tier, ` --tier ${args.tier}`)}`,
  nano_run_check: (args) => `nanoctl check${issueFlag(args)}${flag(args.skipProjectCommands, ' --skip-project-commands')}`,
  nano_accept: (args) => `nanoctl accept${issueFlag(args)}`,
  nano_generate_receipt: (args) => `nanoctl receipt${issueFlag(args)}`,
  nano_rank_candidates: () => '',
  nano_create_worktree: (args) => `nanoctl worktree create ${args.type} ${args.id} ${args.title}`,
  nano_install_hooks: () => 'nanoctl hooks install',
  nano_init: () => 'nanoctl init --yes'
};

// Autonomy flag in .nano/permissions.yml that each suggested tool depends on.
const PERMISSION = {
  nano_start: 'can_read', nano_run_check: 'can_run_safe_tasks', nano_accept: 'can_run_safe_tasks',
  nano_rank_candidates: 'can_run_safe_tasks', nano_generate_receipt: 'can_write',
  nano_install_hooks: 'can_write', nano_init: 'can_write', nano_create_worktree: 'can_write'
};

// Action class (spec 007, RF-B7-1) of each tool when the builder does not tag one.
const ACTION = {
  nano_start: 'update_board', nano_run_check: 'rerun_checks', nano_accept: 'rerun_checks',
  nano_generate_receipt: 'record_evidence', nano_rank_candidates: 'patch_code'
};

function clip(text, max = WHY_MAX) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function human(why, fix) {
  return { tool: null, args: {}, cli: '', why: clip(why), ...(fix?.length ? { fix } : {}) };
}

export function call(tool, args, why, fix) {
  const clean = Object.fromEntries(Object.entries(args ?? {}).filter(([, value]) => value !== undefined));
  return { tool, args: clean, cli: CLI[tool]?.(clean) ?? '', why: clip(why), ...(fix?.length ? { fix } : {}) };
}

function permitted(step, permissions) {
  const key = PERMISSION[step.tool];
  if (!step.tool || !key || permissions?.autonomy?.[key] !== false) return step;
  return human(`${step.tool} vetada por .nano/permissions.yml (${key}: false); peça a um humano`);
}

// Builders may tag a step with its phase (model hint, RF-B8-4) and action
// class (plane, RF-B7-4); finish() turns the tags into the public fields.
export const tag = (step, phase, action) => ({ ...step, ...(phase ? { phase } : {}), ...(action ? { action } : {}) });

// RF-B7-4: a class that needs a human (control plane, or a data class set to
// human) turns the step into a human one, with the reason.
function planed(step, autonomy) {
  if (!step.tool) return step;
  const reason = humanReason(step.action ?? ACTION[step.tool], autonomy);
  return reason ? tag(human(`${reason}: ${step.why}`, step.fix), step.phase) : step;
}

function published(step, hints) {
  const { phase, action, ...rest } = step;
  return { ...rest, model_hint: hintFor(step, hints) };
}

export function finish(steps, ctx) {
  const autonomy = actionAutonomy(ctx.permissions);
  const hints = normalizeModelHints(ctx.ceremony?.model_hints);
  return steps.slice(0, MAX_STEPS).map((step) => published(planed(permitted(step, ctx.permissions), autonomy), hints));
}

// Budget, CI-round cap: when exceeded, stop and ask a human, whatever the tool.
export function guard(ctx = {}) {
  if (ctx.budget?.exceeded) return human('orçamento da faixa esgotado; pedir decisão humana', ctx.budget.fix);
  if (ctx.ciRounds && ctx.ciRounds.count > ctx.ciRounds.cap) {
    return human(`cap de rodadas de CI estourado (${ctx.ciRounds.count}/${ctx.ciRounds.cap}); pedir decisão humana`);
  }
  return null;
}

// RF-A6-2: above warn_pct, a human step comes first, with the numbers.
function progressStep(warning) {
  const tier = warning.tier ? ` ${warning.tier}` : '';
  return tag(human(`${warning.pct}% do orçamento da faixa${tier} (${warning.detail}); reporte progresso e decida continuar`, ['.nano/policies/ceremony.yml budget.warn_pct ajusta o limiar.']), 'board');
}

function withGuard(ctx, build) {
  const stop = guard(ctx);
  if (stop) return finish([stop], ctx);
  const steps = build();
  const warning = ctx.budget?.warning;
  return finish(warning && steps.length ? [progressStep(warning), ...steps] : steps, ctx);
}

// Template placeholders the agent itself left; a missing criterion is the
// project's oracle and stays a human call, like ambiguity and refinement.
const AGENT_FIXES_DOR = new Set(['placeholder']);
// Said once per task beside the coding step (the emitted defaults sit at the CA-22
// size budget): less code written is less output and less context re-read later.
const CRAFT = 'código enxuto: o mínimo que resolve a issue, uma responsabilidade por função, reuso antes de criar, abstração só com segunda implementação real (SOLID sem especulação)';

export function nextForStart(report, ctx = {}) {
  return withGuard(ctx, () => {
    const issue = report.issue?.id ?? ctx.issue;
    if (!report.ready) {
      const blocker = (report.gaps ?? []).find((gap) => gap.severity === 'blocker');
      if (AGENT_FIXES_DOR.has(blocker?.kind)) return [tag(call('nano_start', { issue }, `${blocker.message} Preencha a partir da tarefa e repita o start`), 'plan')];
      return [human(`issue não pronta: ${blocker?.message ?? 'resolva os bloqueios do DoR'}`, blocker?.fix)];
    }
    const check = tag(call('nano_run_check', { issue }, 'issue pronta; validar antes de aceitar', [CRAFT]), ctx.tier === 'complex' ? 'plan' : 'implement', 'patch_code');
    const n = ctx.bestOfN ?? 1;
    if (n <= 1) return [check];
    const rank = { ...tag(call('nano_rank_candidates', { candidates: [] }, `gere ${n} candidatos em worktrees e filtre pelo rank; adote o primeiro que passa`), ctx.tier === 'complex' ? 'plan' : 'implement'), n };
    return [rank, check];
  });
}

function escalation(ctx) {
  const failures = ctx.failures;
  if (!failures?.gate || failures.count < (failures.escalateAfter ?? 3)) return null;
  return `${failures.gate} falhou ${failures.count}x seguidas: escalar para modelo de nível superior ou pedir plano curto a um modelo conselheiro`;
}

// Step descriptor of next-failure.js → step (null stays null).
const built = (desc) => desc && tag(desc.tool ? call(desc.tool, desc.args, desc.why, desc.fix) : human(desc.why, desc.fix), desc.phase, desc.action);

function onlyProofMissing(failed, result) {
  return !result.projectCommandsRun && failed.length === 1 && failed[0].name === 'verification:proof';
}

function failedCheckNext(result, ctx) {
  const failed = (result.checks ?? []).filter((item) => item.status === 'failed');
  const issue = ctx.issue;
  if (onlyProofMissing(failed, result)) {
    return [call('nano_run_check', { issue, skipProjectCommands: false }, 'falta a prova de verificação: rode o check completo', failed[0].fix)];
  }
  const first = failed[0] ?? { name: 'check' };
  // Infra only (RF-A7-1): repeat the check; no escalation hint.
  // In a CI round, infra is not the agent's to repair (RF-B7-8): abstain.
  if (failed.length && failed.every((item) => item.failureClass === 'infra')) {
    if (ctx.ciRound && ctx.repair) return [built(repairStep(ctx, first))];
    return [tag(call('nano_run_check', { issue }, `${first.message ?? `[infra] ${first.name}`}; repita o check`, first.fix), 'rerun')];
  }
  const hint = escalation(ctx);
  const decided = built(earlyStop(ctx, first)) ?? (hint ? tag(human(hint, first.fix), 'repeated_failure') : null) ?? built(repairStep(ctx, first));
  if (decided) return [decided];
  return [tag(call('nano_run_check', { issue }, `corrija ${first.name} e repita o check`, first.fix), failurePhase(ctx, first), 'patch_code')];
}

function exitStep(ctx, why) {
  if (ctx.tier === 'trivial') return call('nano_generate_receipt', { issue: ctx.issue }, `${why}; faixa trivial gera o receipt`);
  const prep = ctx.acceptPrep ?? [];
  return call('nano_accept', { issue: ctx.issue }, prep.length ? `${why}; atualize o quadro como o fix diz e aceite uma vez` : `${why}; validar o aceite`, prep.length ? prep : undefined);
}

export function nextForCheck(result, ctx = {}) {
  return withGuard(ctx, () => {
    if (result.status !== 'passed') return failedCheckNext(result, ctx);
    const proven = !ctx.requireProof || ctx.proof?.proven || result.projectCommandsRun;
    if (!proven) return [call('nano_run_check', { issue: ctx.issue, skipProjectCommands: false }, 'check rápido verde; rode o check completo para gerar a prova')];
    return [exitStep(ctx, 'check verde')];
  });
}

function gapFix(gap) {
  if (Array.isArray(gap?.fix) && gap.fix.length) return gap.fix;
  return gap ? [clip(`${gap.entityId ?? gap.kind}: ${gap.kind} — ${gap.message}`, 160)] : undefined;
}

// Spec 007 B3: a passing canary and a hidden check the agent cannot run are human calls.
const HIDDEN_GAPS = { 'oracle:canary': 'critério impossível passou; humano investiga', 'hidden-unavailable': 'critério oculto sem como rodar; humano configura' };

function hiddenStep(gaps) {
  const found = gaps.find((gap) => HIDDEN_GAPS[gap.kind]);
  return found ? human(`${found.kind}: ${HIDDEN_GAPS[found.kind]}`, gapFix(found)) : null;
}

export function nextForAccept(report, ctx = {}) {
  return withGuard(ctx, () => {
    const gaps = report.gaps ?? [];
    const issue = ctx.issue;
    const tier = gaps.find((gap) => gap.kind === 'tier-underdeclared');
    if (tier) return [tag(call('nano_start', { issue, tier: tier.evidence?.minimum }, `diff excede a faixa ${tier.evidence?.declared}; reentre na faixa mínima`, gapFix(tier)), 'plan')];
    const tamper = gaps.find((gap) => gap.kind === 'oracle:tamper');
    if (tamper) return [human('oracle:tamper: reverta o afrouxamento do oráculo ou peça override humano', gapFix(tamper))];
    const snapshot = gaps.find((gap) => gap.kind === 'oracle:snapshot');
    if (snapshot) return [human('oracle:snapshot: oráculo mudou depois do start; reverta ou peça override humano', gapFix(snapshot))];
    const hidden = hiddenStep(gaps);
    if (hidden) return [hidden];
    const stale = gaps.find((gap) => gap.kind === 'verification:state');
    if (stale) return [call('nano_run_check', { issue }, 'a árvore mudou depois do último check; rode o check e repita o aceite', gapFix(stale))];
    if (report.status === 'passed' || report.status === 'skipped') return [call('nano_generate_receipt', { issue }, 'aceite aprovado; gerar o receipt')];
    const blocker = gaps.find((gap) => ['blocker', 'high'].includes(gap.severity)) ?? gaps[0];
    return [call('nano_accept', { issue }, `corrija ${blocker?.kind ?? 'o aceite'} e repita o aceite`, gapFix(blocker))];
  });
}

export function nextForReceipt(summary, ctx = {}) {
  return withGuard(ctx, () => {
    if (summary.status === 'passed') return [];
    const failed = (summary.checks ?? []).find((item) => item.status === 'failed');
    return [tag(call('nano_run_check', { issue: ctx.issue }, `receipt vermelho em ${failed?.name ?? 'check'}; corrija e repita o check`, failed?.fix), 'diagnosis', 'patch_code')];
  });
}
