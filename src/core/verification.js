import { latestReceipt } from './receipt-store.js';
import { treeState } from './tree-state.js';
import { lastCheck } from './flow-state.js';
import { listCommands } from './commands.js';
import { treeKey } from './check-cache.js';

// Verification proof gate. The Stop hook runs the check with
// --skip-project-commands (no LLM, no arbitrary command in a hook), so the fast
// gate never runs tests. That leaves a hole: "done" is reachable without the
// full oracle ever running green. This gate closes it without breaking the hook
// contract — completion requires a receipt proving the full oracle (project
// commands) passed for the current working tree. Opt-in via policy
// require_verification_proof: off in the Community defaults, on in the
// Enterprise organizational quality policy.
//
// Spec 007 (RF-A4-2): the proof is bound to the tree state (HEAD + local
// changes), not only to the commit — an uncommitted edit after the full check
// used to ride on the unchanged HEAD sha.

export const STALE_PROOF = 'a árvore mudou depois do último check completo';
export const STALE_CHECK = 'a árvore mudou depois do último check';
export const CACHED_MISMATCH = 'resultado em cache não corresponde à chave completa da árvore e da toolchain atuais';

function receiptProblem(receipt) {
  if (!receipt) return 'nenhum receipt de verificação completa encontrado';
  if (receipt.status !== 'passed') return 'último receipt não está verde';
  if (receipt.projectCommandsRun !== true) return 'último receipt não rodou os comandos do projeto (check completo)';
  // Spec 006 RF-19: `check --affected` runs a subset; only the full suite proves completion.
  if (receipt.affected && receipt.affected.mode !== 'full') return 'receipt só rodou testes afetados; rode o check completo';
  return null;
}

function stateProblem(receipt, state) {
  if (state.head && receipt.headSha && receipt.headSha !== state.head) return 'receipt é de outro commit; rode o check completo no estado atual';
  if (!state.stateId) return null;
  if (!receipt.stateId) return 'receipt sem stateId (anterior ao receipt 1.2); rode o check completo no estado atual';
  return receipt.stateId === state.stateId ? null : `${STALE_PROOF}; rode o check completo no estado atual`;
}

// Spec 007, RF-B1-8: a cached result proves the tree only when it was keyed on
// the whole tree (scope `tree`) and its key is the one the current tree,
// catalog command line and toolchain give. A subset result (`graph`) or one
// from another toolchain does not prove the full suite ran on this tree.
async function cacheProblem(root, receipt, state) {
  const entries = receipt.cached ?? [];
  const commands = entries.length ? await listCommands(root) : {};
  for (const entry of entries) {
    if (entry.scope !== 'tree') return `receipt reaproveitou ${entry.command} do cache de testes afetados (escopo ${entry.scope}); rode o check completo`;
    const line = commands[entry.command]?.command;
    if (!line || entry.key !== await treeKey(root, entry.command, line, state.stateId)) return `${CACHED_MISMATCH} (${entry.command}); rode o check completo`;
  }
  return null;
}

// `options.state`: the tree state this check already measured (memo).
export async function verificationProof(root, options = {}) {
  const receipt = await latestReceipt(root);
  const problem = receiptProblem(receipt);
  if (problem) return { proven: false, reason: problem };
  const state = await (options.state ?? treeState(root));
  const stale = stateProblem(receipt, state) ?? await cacheProblem(root, receipt, state);
  if (stale) return { proven: false, reason: stale };
  return { proven: true, headSha: state.head, stateId: state.stateId };
}

// Accept side (RF-A4-3): the last check, of any mode, must have seen the
// current tree. Without a recorded check there is nothing to compare: accept
// runs the criteria itself, and require_verification_proof covers "no check".
export async function stateGap(root, issue, options = {}) {
  const last = await lastCheck(root);
  if (!last?.stateId) return null;
  const state = await (options.state ?? treeState(root));
  if (!state.stateId || state.stateId === last.stateId) return null;
  const run = `nanoctl check${issue ? ` --issue ${issue}` : ''}`;
  return {
    message: `${STALE_CHECK} (${last.at}): o aceite não vale para um estado que nenhum check viu.`,
    evidence: { lastCheck: last.stateId, current: state.stateId },
    fix: [`verification:state: ${STALE_CHECK}; rode o check e repita o aceite: ${run} (MCP: nano_run_check)`]
  };
}
