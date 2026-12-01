// Structured next step (spec 005, RF-02..RF-06, RF-21..RF-24): a pure transition table from a flow result and the
// caller's context to 0..3 steps `{ tool, args, cli, why, fix?, model_hint }`; the model only executes `next[0]`.
// `tool: null` is a human action; an empty list means nothing left to do.

import { actionAutonomy, humanReason } from './planes.js';
import { normalizeModelHints, hintFor } from './model-hint.js';
import { earlyStop, repairStep, failurePhase } from './next-failure.js';
import { cite } from './cite.js';
import { AGENT_FIXES_DOR, CRAFT } from './start-bootstrap.js';
import { CLI, PERMISSION, ACTION } from './next-tables.js';

export { budgetState, WARN_PCT_DEFAULT } from './budget-state.js';

export const TIERS = ['trivial', 'standard', 'complex'];
const MAX_STEPS = 3;
const WHY_MAX = 120;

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

// Builders tag a step with phase (model hint, RF-B8-4) and action class (plane, RF-B7-4); finish() publishes them.
export const tag = (step, phase, action) => ({ ...step, ...(phase ? { phase } : {}), ...(action ? { action } : {}) });
const keepTrust = (from, step) => (from?.untrusted ? { ...step, untrusted: true } : step); // remote-CI input keeps its mark

// RF-B7-4: a class that needs a human (control plane, or data class set to human) becomes a human step.
function planed(step, autonomy) {
  if (!step.tool) return step;
  const reason = humanReason(step.action ?? ACTION[step.tool], autonomy);
  return reason ? keepTrust(step, tag(human(`${reason}: ${step.why}`, step.fix), step.phase)) : step;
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

// Budget blown without progress (spec 008, RF-ORC-1), CI-round cap: stop and ask a human, whatever the tool.
// A task with nothing left (`pending` false, a green receipt) is past the budget question: no enforce.
export function guard(ctx = {}, pending = true) {
  if (pending && ctx.budget?.enforce) return human('orçamento da faixa esgotado sem progresso verificável; reporte e decida continuar ou abortar', ctx.budget.fix);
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

// Spec 008, RF-ORC-2: a loop puts the stop step ahead of the others.
const loopStep = (loop) => tag(human(`laço: a mesma sequência de ${loop.period} chamada(s) repetiu ${loop.repeats}x sem mudar a árvore; pare, reporte e mude a abordagem`), 'repeated_failure');

function withGuard(ctx, build) {
  const steps = build();
  const stop = guard(ctx, steps.length > 0);
  if (stop) return finish([stop], ctx);
  const warning = ctx.budget?.warning;
  // A step that already stops (an escalation) makes the loop step redundant.
  const lead = steps.length ? [ctx.loop && steps[0].tool ? loopStep(ctx.loop) : null, warning ? progressStep(warning) : null].filter(Boolean) : [];
  return finish([...lead, ...steps], ctx);
}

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

// Repeated failure of one gate, or the issue's attempts pool spent (spec 008, RF-ORC-3).
function escalation(ctx) {
  const { pool, failures } = ctx;
  if (pool?.exhausted) return `pool de tentativas esgotado (${pool.used}/${pool.limit} árvores reprovadas): escalar modelo ou pedir plano a um conselheiro; zerar é override humano`;
  if (!failures?.gate || failures.count < (failures.escalateAfter ?? 3)) return null;
  return `${failures.gate} falhou ${failures.count}x seguidas: escalar para modelo de nível superior ou pedir plano curto a um modelo conselheiro`;
}

// Step descriptor of next-failure.js → step (null stays null).
const built = (desc) => desc && { ...tag(desc.tool ? call(desc.tool, desc.args, desc.why, desc.fix) : human(desc.why, desc.fix), desc.phase, desc.action), ...(desc.untrusted ? { untrusted: true } : {}) };

function onlyProofMissing(failed, result) {
  return !result.projectCommandsRun && failed.length === 1 && failed[0].name === 'verification:proof';
}

function failedCheckNext(result, ctx) {
  const failed = (result.checks ?? []).filter((item) => item.status === 'failed');
  const issue = ctx.issue;
  if (onlyProofMissing(failed, result)) {
    return [call('nano_run_check', { issue, skipProjectCommands: false, affected: false }, 'falta a prova de verificação: rode o check completo', failed[0].fix)];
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
  // A gate from a remote CI is untrusted: its name is quoted, and the step says so.
  return [keepTrust(first, tag(call('nano_run_check', { issue }, `corrija ${first.untrusted ? cite(first.name, 60) : first.name} e repita o check`, first.fix), failurePhase(ctx, first), 'patch_code'))];
}

function exitStep(ctx, why) {
  if (ctx.tier === 'trivial') return call('nano_generate_receipt', { issue: ctx.issue }, `${why}; faixa trivial gera o receipt`);
  const prep = ctx.acceptPrep ?? [];
  return call('nano_accept', { issue: ctx.issue }, prep.length ? `${why}; atualize o quadro como o fix diz e aceite uma vez` : `${why}; validar o aceite`, prep.length ? prep : undefined);
}

// Spec 008 (cost wave): the iterative check ran the affected subset. A green
// subset is not completion, so before accept the agent runs the full suite
// once (`affected: false`); verification.js rejects an affected receipt anyway.
const affectedOnly = (result) => result.affected && result.affected.mode !== 'full';

export function nextForCheck(result, ctx = {}) {
  return withGuard(ctx, () => {
    if (result.status !== 'passed') return failedCheckNext(result, ctx);
    if (affectedOnly(result)) return [call('nano_run_check', { issue: ctx.issue, affected: false }, 'testes afetados verdes; rode a suíte completa antes de aceitar', ['o check afetado é atalho de desenvolvimento; só a suíte completa prova conclusão'])];
    const proven = !ctx.requireProof || ctx.proof?.proven || result.projectCommandsRun;
    if (!proven) return [call('nano_run_check', { issue: ctx.issue, skipProjectCommands: false, affected: false }, 'check rápido verde; rode o check completo para gerar a prova')];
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

// Reverting is the agent's move; a human only after repeated failure (field report: it asked too much).
function oracleStep(gaps, ctx) {
  const oracle = gaps.find((gap) => gap.kind === 'oracle:tamper' || gap.kind === 'oracle:snapshot');
  if (!oracle) return null;
  const repeated = escalation(ctx);
  if (repeated) return tag(human(repeated, gapFix(oracle)), 'repeated_failure');
  return tag(call('nano_run_check', { issue: ctx.issue }, `${oracle.kind}: reverta o que o fix aponta e repita o check`, gapFix(oracle)), 'implement', 'patch_code');
}

export function nextForAccept(report, ctx = {}) {
  return withGuard(ctx, () => {
    const gaps = report.gaps ?? [];
    const issue = ctx.issue;
    const tier = gaps.find((gap) => gap.kind === 'tier-underdeclared');
    if (tier) return [tag(call('nano_start', { issue, tier: tier.evidence?.minimum }, `diff excede a faixa ${tier.evidence?.declared}; reentre na faixa mínima`, gapFix(tier)), 'plan')];
    const oracle = oracleStep(gaps, ctx);
    if (oracle) return [oracle];
    const hidden = hiddenStep(gaps);
    if (hidden) return [hidden];
    const stale = gaps.find((gap) => gap.kind === 'verification:state');
    if (stale) return [call('nano_run_check', { issue, affected: false }, 'a árvore mudou depois do último check; rode o check completo e repita o aceite', gapFix(stale))];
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
