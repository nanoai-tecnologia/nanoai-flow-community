// Structured next step (spec 005, RF-02..RF-06, RF-21..RF-24). A pure
// transition table: given the result of a flow tool and a context gathered by
// the caller (tier, verification proof, failure history, budget, permissions),
// it returns 0..3 steps `{ tool, args, cli, why, fix? }`. The Nano Engine plans
// the flow deterministically; the model only executes `next[0]`.
// `tool: null` is a human action; an empty list means nothing left to do.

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
  nano_install_hooks: () => 'nanoctl hooks install',
  nano_init: () => 'nanoctl init --yes'
};

// Autonomy flag in .nano/permissions.yml that each suggested tool depends on.
const PERMISSION = {
  nano_start: 'can_read', nano_run_check: 'can_run_safe_tasks', nano_accept: 'can_run_safe_tasks',
  nano_rank_candidates: 'can_run_safe_tasks', nano_generate_receipt: 'can_write',
  nano_install_hooks: 'can_write', nano_init: 'can_write'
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

export function finish(steps, ctx) {
  return steps.slice(0, MAX_STEPS).map((step) => permitted(step, ctx.permissions));
}

// Budget, CI-round cap: when exceeded, stop and ask a human, whatever the tool.
export function guard(ctx = {}) {
  if (ctx.budget?.exceeded) return human('orçamento da faixa esgotado; pedir decisão humana', ctx.budget.fix);
  if (ctx.ciRounds && ctx.ciRounds.count > ctx.ciRounds.cap) {
    return human(`cap de rodadas de CI estourado (${ctx.ciRounds.count}/${ctx.ciRounds.cap}); pedir decisão humana`);
  }
  return null;
}

export function budgetState(usage, budget) {
  if (!usage || !budget) return null;
  const tokens = (usage.tokens?.input ?? 0) + (usage.tokens?.output ?? 0);
  const overTurns = Number.isFinite(budget.turns) && (usage.turns ?? 0) > budget.turns;
  const overTokens = Number.isFinite(budget.tokens) && tokens > budget.tokens;
  if (!overTurns && !overTokens) return { exceeded: false };
  const detail = overTurns ? `turnos ${usage.turns}/${budget.turns}` : `tokens ${tokens}/${budget.tokens}`;
  return { exceeded: true, fix: [`.nano/policies/ceremony.yml budget: ${detail}; humano decide subir a faixa ou encerrar.`] };
}

function withGuard(ctx, build) {
  const stop = guard(ctx);
  return finish(stop ? [stop] : build(), ctx);
}

export function nextForStart(report, ctx = {}) {
  return withGuard(ctx, () => {
    const issue = report.issue?.id ?? ctx.issue;
    if (!report.ready) {
      const blocker = (report.gaps ?? []).find((gap) => gap.severity === 'blocker');
      return [human(`issue não pronta: ${blocker?.message ?? 'resolva os bloqueios do DoR'}`)];
    }
    const check = call('nano_run_check', { issue }, 'issue pronta; validar antes de aceitar');
    const n = ctx.bestOfN ?? 1;
    if (n <= 1) return [check];
    const rank = { ...call('nano_rank_candidates', { candidates: [] }, `gere ${n} candidatos em worktrees e filtre pelo rank; adote o primeiro que passa`), n };
    return [rank, check];
  });
}

function escalation(ctx) {
  const failures = ctx.failures;
  if (!failures?.gate || failures.count < (failures.escalateAfter ?? 3)) return null;
  return `${failures.gate} falhou ${failures.count}x seguidas: escalar para modelo de nível superior ou pedir plano curto a um modelo conselheiro`;
}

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
  const hint = escalation(ctx);
  if (hint) return [human(hint, first.fix)];
  return [call('nano_run_check', { issue }, `corrija ${first.name} e repita o check`, first.fix)];
}

function exitStep(ctx, why) {
  if (ctx.tier === 'trivial') return call('nano_generate_receipt', { issue: ctx.issue }, `${why}; faixa trivial gera o receipt`);
  return call('nano_accept', { issue: ctx.issue }, `${why}; validar o aceite`);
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

export function nextForAccept(report, ctx = {}) {
  return withGuard(ctx, () => {
    const gaps = report.gaps ?? [];
    const issue = ctx.issue;
    const tier = gaps.find((gap) => gap.kind === 'tier-underdeclared');
    if (tier) return [call('nano_start', { issue, tier: tier.evidence?.minimum }, `diff excede a faixa ${tier.evidence?.declared}; reentre na faixa mínima`, gapFix(tier))];
    const tamper = gaps.find((gap) => gap.kind === 'oracle:tamper');
    if (tamper) return [human('oracle:tamper: reverta o afrouxamento do oráculo ou peça override humano', gapFix(tamper))];
    const snapshot = gaps.find((gap) => gap.kind === 'oracle:snapshot');
    if (snapshot) return [human('oracle:snapshot: oráculo mudou depois do start; reverta ou peça override humano', gapFix(snapshot))];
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
    return [call('nano_run_check', { issue: ctx.issue }, `receipt vermelho em ${failed?.name ?? 'check'}; corrija e repita o check`, failed?.fix)];
  });
}
