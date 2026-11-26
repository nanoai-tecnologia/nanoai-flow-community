import { latestReceipt, recordText } from './receipt-store.js';
import { treeState } from './tree-state.js';
import { lastCheck } from './flow-state.js';
import { contentTree, ritualChanges } from './content-tree.js';
import { listCommands } from './commands.js';
import { treeKey, entryIntact } from './check-cache.js';
import { judgedContent } from './judged-tree.js';
import { gitRun } from './git.js';
import { verifyReceiptChain, isChained } from './receipt-chain.js';
import { signingConfig, verifySignature } from './receipt-sign.js';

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
export const CACHE_CHANGED = 'a entrada de cache em que o receipt se apoiou mudou ou sumiu depois do receipt';
export const BROKEN_CHAIN = 'cadeia de receipts quebrada';
export const CHAIN_HUMAN_STEP = 'Passo humano: inspecione com `nanoctl receipt verify`; se o histórico foi adulterado, arquive .nano/receipts e .nano/state/receipt-chain.json fora do projeto e gere um receipt novo com o check completo';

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
  const content = entries.length ? await judgedContent(root, state.stateId) : null;
  for (const entry of entries) {
    if (entry.scope !== 'tree') return `receipt reaproveitou ${entry.command} do cache de testes afetados (escopo ${entry.scope}); rode o check completo`;
    const line = commands[entry.command]?.command;
    if (!line || entry.key !== await treeKey(root, entry.command, line, state.stateId, content)) return `${CACHED_MISMATCH} (${entry.command}); rode o check completo`;
    // Spec 007 C3 (RF-C3-8): the entry the receipt pinned must still be the same.
    if (entry.digest && !(await entryIntact(root, entry.key, entry.digest))) return `${CACHE_CHANGED} (${entry.command}); rode o check completo`;
  }
  return null;
}

function chainReason(broken) {
  const where = `${broken.store === 'dir' ? 'pastas de receipt' : 'receipts.jsonl'}, registro ${broken.position}${broken.receiptId ? ` (${broken.receiptId})` : ''}`;
  return `${BROKEN_CHAIN} em ${where}: ${broken.reason}. ${CHAIN_HUMAN_STEP}`;
}

async function signatureProblem(root, receipt) {
  const config = await signingConfig(root);
  if (!config.requireSignature) return null;
  if (receipt.cached?.length) return 'require_signature: resultado em cache não prova (a entrada não é assinada); rode o check completo, que no modo estrito não usa cache';
  const result = await verifySignature(root, receipt.receiptId, await recordText(root, receipt.receiptId), config);
  return result.valid ? null : `require_signature: assinatura do último receipt inválida (${result.reason}); gere o receipt com receipt.sign: ssh e a chave de um signatário de .nano/policies/allowed_signers`;
}

// Spec 007 C3 (RF-C3-5, RF-C3-6): the receipt sits on an intact hash chain and,
// in strict mode, carries a valid signature.
async function integrityProblem(root, receipt) {
  if (!isChained(receipt)) return 'receipt sem cadeia de hash (anterior ao receipt 1.3); rode o check completo e gere um receipt novo';
  const chain = await verifyReceiptChain(root);
  return chain.ok ? signatureProblem(root, receipt) : chainReason(chain.broken);
}

// `options.state`: the tree state this check already measured (memo).
export async function verificationProof(root, options = {}) {
  const receipt = await latestReceipt(root);
  const problem = receiptProblem(receipt) ?? await integrityProblem(root, receipt);
  if (problem) return { proven: false, reason: problem };
  const state = await (options.state ?? treeState(root));
  const stale = stateProblem(receipt, state) ?? await cacheProblem(root, receipt, state);
  if (stale) return { proven: false, reason: stale };
  return { proven: true, headSha: state.head, stateId: state.stateId };
}

// Accept side (RF-A4-3): the last check, of any mode, must have seen the
// current content. Without a recorded check there is nothing to compare: accept
// runs the criteria itself, and require_verification_proof covers "no check".
export async function stateGap(root, issue, options = {}) {
  const last = await lastCheck(root);
  if (!last?.stateId) return null;
  const state = await (options.state ?? treeState(root));
  if (!state.stateId) return null;
  if (state.stateId === last.stateId && !(await movedOutside(root, last))) return null;
  const content = await sameContent(root, last);
  const run = `nanoctl check${issue ? ` --issue ${issue}` : ''}`;
  if (content.same) return content.marked ? markedGap(root, { last, state, content, run }, options) : null;
  return {
    message: `${STALE_CHECK} (${last.at}): o aceite não vale para um estado que nenhum check viu.`,
    evidence: { lastCheck: last.stateId, current: state.stateId, ...(content.current ? { lastContent: last.contentTree, currentContent: content.current } : {}) },
    fix: [`verification:state: ${STALE_CHECK}; rode o check e repita o aceite: ${run} (MCP: nano_run_check)`]
  };
}

// The stateId sees the project only. In a project inside a larger repository
// a test may import from outside it; the content tree covers the whole
// repository, so an outside edit after the check is a tree no check saw
// (ritualChanges then answers false: the file is not the project's).
async function movedOutside(root, last) {
  if (!last.contentTree) return false;
  const prefix = await gitRun(root, ['rev-parse', '--show-prefix']);
  if (!prefix.ok || !prefix.stdout.trim()) return false;
  return (await contentTree(root)) !== last.contentTree;
}

// Only marks moved (criteria, card). A green check had a green trace, and the
// trace is the part of the check that reads them: run it again (no command, no
// test) instead of asking for the whole check.
async function markedGap(root, { last, state, content, run }, options) {
  // Loaded here: the Stop hook and the gates import this module (spec 006).
  const { trace } = await import('./trace.js');
  const report = await trace(root, { input: options.input, inputPath: options.inputPath, optional: true, write: false });
  if (report.status !== 'failed') return notesNotice(last, content.notes);
  const gaps = report.gaps.filter((item) => ['blocker', 'high'].includes(item.severity)).map(({ kind, entityId, message }) => ({ kind, entityId, message }));
  return {
    message: `${STALE_CHECK} (${last.at}) só nas marcações e notas, mas o trace reprova o estado atual: ${gaps.map((item) => `${item.kind} (${item.entityId})`).join(', ')}.`,
    evidence: { lastCheck: last.stateId, current: state.stateId, lastContent: last.contentTree, currentContent: content.current, trace: gaps },
    fix: [`verification:state: corrija o card ou critério apontado pelo trace (nanoctl trace) ou rode o check: ${run} (MCP: nano_run_check)`]
  };
}

// Notes written after the check do not block (content-tree.js), but accept
// says which ones no check saw: a reviewer, or CI, judges them.
function notesNotice(last, notes = []) {
  if (!notes.length) return null;
  return {
    kind: 'verification:notes',
    severity: 'low',
    message: `Notas editadas depois do último check (${last.at}), que nenhum check viu: ${notes.join(', ')}.`,
    evidence: { lastCheck: last.stateId, notes }
  };
}

// The stateId moved, but that is not yet a tree no check saw (eval, spec 007):
// a commit of exactly the checked content keeps the content tree, and ticking
// criteria marks, moving the card and writing the closing notes are the accept
// ritual itself. Anything else stays stale.
async function sameContent(root, last) {
  if (!last.contentTree) return { same: false };
  const current = await contentTree(root);
  if (!current) return { same: false };
  if (current === last.contentTree) return { same: true, current };
  const changes = await ritualChanges(root, last.contentTree, current);
  return { same: changes.only, marked: changes.only, notes: changes.notes, current };
}
