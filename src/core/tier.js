import { TIERS } from './next.js';
import { tierPolicy } from './ceremony.js';
import { matchesAny } from './scope.js';
import { BOOKKEEPING } from './tree-state.js';

// Tier of an issue and the diff check that keeps it honest (spec 005, RF-14,
// RF-17, RF-18). The declared tier picks the ceremony; the measured diff decides
// whether the declaration holds. An agent may raise its tier freely; lowering it
// needs a human override.

export const tierRank = (tier) => TIERS.indexOf(tier);

export function validTier(tier) {
  if (tier === undefined || tier === null || tier === '') return null;
  if (!TIERS.includes(tier)) throw new Error(`tier inválido: ${tier}. Aceitos: ${TIERS.join(', ')}`);
  return tier;
}

// Field `tier` or label `tier:<tier>`; absent = policy default (standard).
export function declaredTier(issue, ceremony) {
  const label = (issue?.labels ?? []).map(String).find((item) => /^tier:/i.test(item));
  const value = issue?.tier ?? label?.slice(5).toLowerCase();
  return TIERS.includes(value) ? value : ceremony.default_tier;
}

export function sensitiveFiles(diff, ceremony) {
  return diff.files.map((file) => file.path.split('\\').join('/')).filter((rel) => matchesAny(rel, ceremony.sensitive_paths));
}

function fits(policy, stats) {
  if (Number.isFinite(policy.max_files) && stats.files > policy.max_files) return false;
  if (Number.isFinite(policy.max_lines) && stats.lines > policy.max_lines) return false;
  return policy.allow_sensitive !== false || !stats.sensitive.length;
}

// What the size of a task counts (eval, spec 007): its code, tests and config.
// Engine bookkeeping, the board (trace-input.json), the SDD artifacts the flow
// itself asks for (specs/, work items) and the context files `emit` derives
// from .nano/model/rules.md (`generated`, unchanged copies only) are not task
// size: counted, they pushed every eval task past standard (18 files where 5
// were code). Sensitive paths still look at the whole diff.
// Only documents and data leave the count: code or a script under specs/ or
// .nano/ is task size like anywhere else, so the exemption is not a place to
// hide a change. Paths compare lowercased (win32 reaches `Specs/` as `specs/`).
const CEREMONY = [/^specs\//, /^\.nano\/work-items\//, /^(\.nano\/)?trace-input\.json$/];
const ARTIFACT = /\.(md|json|jsonl|ya?ml|txt)$/;
const posix = (rel) => rel.replace(/\\/g, '/').toLowerCase();
const isBookkeeping = (rel) => BOOKKEEPING.some((entry) => rel === entry.toLowerCase() || rel.startsWith(`${entry.toLowerCase()}/`));
const exempt = (rel) => ARTIFACT.test(rel) && (isBookkeeping(rel) || CEREMONY.some((pattern) => pattern.test(rel)));

export function sizedFiles(diff, generated = []) {
  const skip = new Set(generated.map(posix));
  return diff.files.filter((file) => {
    const rel = posix(file.path);
    return !exempt(rel) && !skip.has(rel);
  });
}

export function measure(diff, ceremony, generated = []) {
  const files = sizedFiles(diff, generated);
  return { files: files.length, lines: files.reduce((sum, file) => sum + file.added + file.deleted, 0), sensitive: sensitiveFiles(diff, ceremony) };
}

export function minimumTier(stats, ceremony) {
  return TIERS.find((tier) => fits(tierPolicy(ceremony, tier), stats)) ?? TIERS.at(-1);
}

export function tierGap(issueId, declared, diff, ceremony, generated = []) {
  if (!diff) return null;
  const stats = measure(diff, ceremony, generated);
  const minimum = minimumTier(stats, ceremony);
  if (tierRank(minimum) <= tierRank(declared)) return null;
  const sensitive = stats.sensitive.length ? `; paths sensíveis: ${stats.sensitive.slice(0, 3).join(', ')}` : '';
  const message = `Faixa ${declared} subdeclarada: diff com ${stats.files} arquivo(s) e ${stats.lines} linha(s)${sensitive}. Faixa mínima: ${minimum}.`;
  const fix = [`.nano/policies/ceremony.yml tiers.${declared}: diff excede o limite; reentre com nano_start { issue: "${issueId}", tier: "${minimum}" }.`];
  return { kind: 'tier-underdeclared', severity: 'blocker', entityId: issueId, message, evidence: { declared, minimum, ...stats }, fix };
}

// Effective tier at start: the requested one when it raises the declared tier;
// a lower one only with a human override `tier:<tier>` for this issue.
export function effectiveTier(declared, requested, released) {
  if (!requested || requested === declared) return { tier: declared, source: 'declared' };
  if (tierRank(requested) > tierRank(declared)) return { tier: requested, source: 'raised' };
  if (released.has(`tier:${requested}`)) return { tier: requested, source: 'override' };
  return { tier: declared, source: 'declared', refused: `rebaixar ${declared} → ${requested} exige override humano (tier:${requested})` };
}
