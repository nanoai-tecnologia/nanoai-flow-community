// Decisions `next` takes on a red check beyond "fix and rerun" (spec 007, B7
// and B8): stop early on a failure signature that already sank other issues,
// suggest a localized repair, send a control-plane failure to a human, or
// abstain in a CI round. Pure: each returns a step descriptor
// `{ tool, args?, why, fix, phase, action? }` (tool null = human) that next.js
// turns into a step, or null when it has nothing to say.

const FIX_MAX = 160;
const line = (text) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > FIX_MAX ? `${value.slice(0, FIX_MAX - 1)}…` : value;
};
const firstFix = (first) => (first.fix ?? []).slice(0, 2);

// RF-B8-3: the signature already sank other issues; stop before escalate_after.
export function earlyStop(ctx, first) {
  const prior = ctx.history;
  if (!prior?.issues?.length) return null;
  const why = `pare e escale: ${prior.gate} já falhou assim em ${prior.issues.join(', ')} (sem aceite ou após escalate_after)`;
  return { tool: null, why, fix: [line(prior.sig), ...firstFix(first)], phase: 'repeated_failure' };
}

const evidence = (repair, first) => [line(`${repair.at ?? repair.evidence?.join(', ') ?? '?'}: ${repair.kind} ${repair.test ?? ''} — ${repair.reason}`), ...firstFix(first)];

// RF-B7-7..RF-B7-9: localized repair, control-plane failure, or abstention in a CI round.
export function repairStep(ctx, first) {
  const repair = ctx.repair;
  if (!repair) return null;
  if (repair.control) return { tool: null, why: `${repair.reason}; humano decide`, fix: evidence(repair, first), phase: 'diagnosis', action: repair.control };
  if (repair.eligible) {
    const fix = [line(`${repair.at}: ${repair.kind} ${repair.test ?? ''} — corrija o código do diff sem afrouxar o teste.`), ...firstFix(first)];
    const why = `reparo: ${repair.test ?? repair.kind} falhou em ${repair.at}; corrija e repita o check`;
    return { tool: 'nano_run_check', args: { issue: ctx.issue }, why, fix, phase: 'implement', action: 'patch_code' };
  }
  if (!ctx.ciRound) return null;
  return { tool: null, why: `reparo de CI abstido: ${repair.reason}; escale com a evidência`, fix: evidence(repair, first), phase: 'diagnosis' };
}

// RF-B8-4: a second failure in a row is a repeated failure; a fix that names
// file:line is mechanical; anything else needs a diagnosis first.
export function failurePhase(ctx, first) {
  if ((ctx.failures?.count ?? 0) >= 2) return 'repeated_failure';
  return /^[^\s:]+:\d+/.test(first.fix?.[0] ?? '') ? 'implement' : 'diagnosis';
}
