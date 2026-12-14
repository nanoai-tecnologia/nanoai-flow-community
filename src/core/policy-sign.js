import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, writeText, ensureDir, exists } from './fs.js';
import { readSecurity, ruleEnabled } from './policy.js';
import { sshKeygen, ALLOWED_SIGNERS } from './receipt-sign.js';

// GRD-02: signed policies (reuse spec 007 C3 signing). Governance lives in
// .nano/policies and .nano/permissions.yml — the very files the tamper gate
// protects in a diff. A diff gate cannot vouch for a policy that was already
// weakened on the base, so this adds state-level integrity: under
// `security.rules.require_signed_policies`, every policy file must carry a
// detached ssh signature (namespace nano-policy) made by a signer in
// allowed_signers, verified against the file's current bytes. The signature is
// produced offline by a human with `ssh-keygen -Y sign`; the engine never holds
// a private key. Fail-closed: no signature, no signers, no ssh-keygen or a
// signature that does not match all deny — the safe default is to refuse, not
// to trust. The flag is opt-in, so an unconfigured project behaves as before.

export const POLICY_NAMESPACE = 'nano-policy';
export const POLICY_SIG_DIR = path.join('.nano', 'policies', 'sig');

const posix = (rel) => rel.split(path.sep).join('/');
const sigFile = (root, rel) => path.join(root, POLICY_SIG_DIR, `${path.basename(rel)}.sig`);
export const relSig = (rel) => `${posix(POLICY_SIG_DIR)}/${path.basename(rel)}.sig`;

/** Whether policies must be signed, and where the trusted signers live. */
export async function signingPolicyConfig(root) {
  const security = await readSecurity(root).catch(() => null);
  return {
    required: ruleEnabled(security, 'require_signed_policies', false),
    allowedSigners: path.join(root, ALLOWED_SIGNERS)
  };
}

/** Policy files whose integrity the signature covers: every `.nano/policies/*.yml`
 *  plus `.nano/permissions.yml`. The sig directory holds `.sig` files and
 *  allowed_signers has no `.yml`, so both fall outside on their own. */
export async function listPolicyFiles(root) {
  const dir = path.join(root, '.nano', 'policies');
  const names = await fs.readdir(dir).catch(() => []);
  const files = names.filter((name) => name.endsWith('.yml')).map((name) => `.nano/policies/${name}`);
  if (await exists(path.join(root, '.nano', 'permissions.yml'))) files.push('.nano/permissions.yml');
  return files.sort();
}

async function principalsOf(sig, allowed) {
  const found = await sshKeygen(['-Y', 'find-principals', '-s', sig, '-f', allowed]);
  return found.ok ? found.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
}

/** { valid, principal?, reason? } of the detached signature over a policy file's
 *  current bytes. Every failure path returns valid:false (fail-closed). */
export async function verifyPolicyFile(root, rel, config) {
  const sig = sigFile(root, rel);
  if (!(await exists(sig))) return { valid: false, reason: 'sem assinatura' };
  if (!(await exists(config.allowedSigners))) return { valid: false, reason: `sem ${posix(ALLOWED_SIGNERS)} (signatários permitidos)` };
  const text = await readText(path.join(root, rel), null).catch(() => null);
  if (text === null) return { valid: false, reason: 'policy não encontrada' };
  for (const principal of await principalsOf(sig, config.allowedSigners)) {
    const result = await sshKeygen(['-Y', 'verify', '-f', config.allowedSigners, '-I', principal, '-n', POLICY_NAMESPACE, '-s', sig], text);
    if (result.ok) return { valid: true, principal };
  }
  return { valid: false, reason: 'assinatura não confere com o conteúdo ou com nenhum signatário permitido' };
}

/** Findings for every policy that fails to verify. Empty when the flag is off:
 *  one security.yml read, no file listing and no ssh-keygen in the common case. */
export async function policySignatureFindings(root, config) {
  const cfg = config ?? await signingPolicyConfig(root);
  if (!cfg.required) return [];
  const out = [];
  for (const rel of await listPolicyFiles(root)) {
    const verdict = await verifyPolicyFile(root, rel, cfg);
    if (!verdict.valid) out.push({ kind: 'policy-sig-invalid', file: rel, detail: verdict.reason });
  }
  return out;
}

/** Produce a detached signature for a policy file (the offline human step,
 *  mirrored in tests). `key` is an ssh private/public key path. */
export async function signPolicyFile(root, rel, key) {
  const text = await readText(path.join(root, rel), null).catch(() => null);
  if (text === null) return { status: 'failed', reason: 'policy não encontrada' };
  const result = await sshKeygen(['-Y', 'sign', '-q', '-f', key, '-n', POLICY_NAMESPACE], text);
  if (!result.ok || !result.stdout.includes('BEGIN SSH SIGNATURE')) return { status: 'failed', reason: result.reason ?? 'ssh-keygen não devolveu assinatura' };
  await ensureDir(path.join(root, POLICY_SIG_DIR));
  await writeText(sigFile(root, rel), result.stdout);
  return { status: 'signed', file: relSig(rel) };
}
