import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, exists } from './fs.js';
import { headSha } from './git.js';

// Verification proof gate. The Stop hook runs the check with
// --skip-project-commands (no LLM, no arbitrary command in a hook), so the fast
// gate never runs tests. That leaves a hole: "done" is reachable without the
// full oracle ever running green. This gate closes it without breaking the hook
// contract — completion requires a receipt proving the full oracle (project
// commands) passed for the current commit. Opt-in via policy
// require_verification_proof: off in the Community defaults, on in the
// Enterprise organizational quality policy.

async function latestReceipt(root) {
  const dir = path.join(root, '.nano', 'receipts');
  if (!(await exists(dir))) return null;
  const entries = (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  if (!entries.length) return null;
  const newest = entries.sort().at(-1);
  const summaryPath = path.join(dir, newest, 'summary.json');
  if (!(await exists(summaryPath))) return null;
  try { return JSON.parse(await readText(summaryPath)); } catch { return null; }
}

export async function verificationProof(root) {
  const receipt = await latestReceipt(root);
  if (!receipt) return { proven: false, reason: 'nenhum receipt de verificação completa encontrado' };
  if (receipt.status !== 'passed') return { proven: false, reason: 'último receipt não está verde' };
  if (receipt.projectCommandsRun !== true) return { proven: false, reason: 'último receipt não rodou os comandos do projeto (check completo)' };
  // Spec 006 RF-19: `check --affected` runs a subset; only the full suite proves completion.
  if (receipt.affected && receipt.affected.mode !== 'full') return { proven: false, reason: 'receipt só rodou testes afetados; rode o check completo' };
  const head = await headSha(root);
  if (head && receipt.headSha && receipt.headSha !== head) return { proven: false, reason: 'receipt é de outro commit; rode o check completo no estado atual' };
  return { proven: true, headSha: head };
}
