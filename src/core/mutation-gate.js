import { mutationOfTree, mutationSettings } from './mutation-run.js';
import { readQuality } from './policy.js';

// Accept side of the diff mutation (spec 007, B2): turns a mutation report
// into accept gaps. Split from mutation-run.js, which runs the mutants.

export const SURVIVOR = 'mutation:survivor';
export const TREE_MOVED = 'mutation:tree';
const BLOCKING = ['blocker', 'high'];

function survivorFix(item) {
  const ran = item.unconfirmed ? `os ${item.tests} teste(s) mais específicos passaram (sem orçamento para confirmar com todos)` : `${item.tests} teste(s) rodaram e passaram`;
  const reach = item.tests ? ran : 'nenhum teste alcança o arquivo';
  return `${item.file}:${item.line} (${item.operator}): \`${item.original}\` → \`${item.replacement}\`; ${reach}. Escreva um teste que falhe com essa troca.`;
}

// A confirmed survivor blocks a complex issue; an unconfirmed one (budget ran
// out before every reaching test ran) only warns.
const severityOf = (tier, survived) => (tier === 'complex' && survived.some((item) => !item.unconfirmed) ? 'blocker' : 'medium');

/** Gaps of a mutation report: survivors (medium on standard, blocker on complex) and a moved tree. */
export function mutationGaps(issueId, tier, report) {
  const gaps = [];
  const survived = report.survived ?? [];
  if (survived.length) {
    const where = survived.slice(0, 3).map((item) => `${item.file}:${item.line} (${item.operator})`).join(', ');
    gaps.push({ kind: SURVIVOR, severity: severityOf(tier, survived), entityId: issueId, message: `${survived.length} mutante(s) do diff sobreviveram aos testes: ${where}.`, evidence: { survived }, fix: survived.slice(0, 5).map(survivorFix) });
  }
  if (report.treeIntact === false) gaps.push({ kind: TREE_MOVED, severity: 'medium', entityId: issueId, message: 'A árvore mudou durante a mutação (edição concorrente?); repita o aceite.', evidence: {} });
  return gaps;
}

/**
 * Mutation step of `accept --issue` (RF-B2-7, RF-B2-8): only for the claimed
 * issue, in the tiers listed in `rules.mutation.tiers` (complex by default), and only when nothing already blocks the
 * accept — a suite run per mutant is the most expensive part of an accept.
 */
export async function mutationStep(root, issue, tier, diff, options, current) {
  if (!options.issue || issue.id !== options.measureIssue || options.runTests === false || options.mutation === false) return null;
  if (tier === 'trivial' || current.some((gap) => BLOCKING.includes(gap.severity))) return null;
  if (!mutationSettings(options.quality ?? await readQuality(root)).tiers.includes(tier)) return null;
  const report = await mutationOfTree(root, diff, options);
  return { report, gaps: mutationGaps(issue.id, tier, report) };
}
