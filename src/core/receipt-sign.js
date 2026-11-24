import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { writeText, ensureDir, exists } from './fs.js';
import { readProject } from './config.js';
import { readQuality } from './policy.js';
import { RECEIPTS_DIR } from './receipt-chain.js';

// Optional receipt signature (spec 007, C3, RF-C3-4, RF-C3-6): `receipt.sign:
// ssh` signs the exact stored bytes of a receipt with `ssh-keygen -Y sign`
// (namespace nano-receipt), sigstore-like but offline. The detached signature
// lands in .nano/receipts/sig/<receiptId>.sig; nothing about the key enters
// the receipt. The engine never generates nor stores a private key: the key
// path comes from `receipt.key` or NANO_RECEIPT_KEY (a public key works when
// the private one sits in ssh-agent). Verification trusts only the signers in
// .nano/policies/allowed_signers, a human-owned file the project cannot point
// elsewhere. A signature is worth what the key's custody is worth.

export const NAMESPACE = 'nano-receipt';
export const SIG_DIR = path.join(RECEIPTS_DIR, 'sig');
export const ALLOWED_SIGNERS = path.join('.nano', 'policies', 'allowed_signers');
const TIMEOUT_MS = 20000;

const expandHome = (file) => (file.startsWith('~') ? path.join(os.homedir(), file.slice(1)) : file);

/** `receipt.sign`, `receipt.key` and whether the proof requires a signature. */
export async function signingConfig(root) {
  const project = await readProject(root).catch(() => null);
  const raw = project?.receipt && typeof project.receipt === 'object' ? project.receipt : {};
  const proofRule = (await readQuality(root).catch(() => null))?.rules?.require_verification_proof;
  const key = process.env.NANO_RECEIPT_KEY || (typeof raw.key === 'string' ? raw.key : null);
  return {
    sign: raw.sign === 'ssh' ? 'ssh' : null,
    key: key ? path.resolve(root, expandHome(key)) : null,
    requireSignature: raw.require_signature === true || proofRule?.require_signature === true,
    allowedSigners: path.join(root, ALLOWED_SIGNERS)
  };
}

// RF-C3-8: under require_signature the receipt's check runs without the result cache.
export const freshCacheFor = async (root) => (await signingConfig(root)).requireSignature || undefined;

// One ssh-keygen run with `input` on stdin. Never throws: a missing binary,
// a timeout (a passphrase prompt with no terminal) or an error come back as data.
export function sshKeygen(args, input = '') {
  return new Promise((resolve) => {
    let child;
    try { child = spawn('ssh-keygen', args, { windowsHide: true }); } catch (error) { resolve({ ok: false, reason: error.message }); return; }
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, reason: error.code === 'ENOENT' ? 'ssh-keygen não encontrado' : error.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, code, stdout, stderr, reason: code === 0 ? null : stderr.trim() || `ssh-keygen saiu com ${code}` }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// A receiptId read from a receipt line names a file only inside SIG_DIR.
const sigFile = (root, receiptId) => path.join(root, SIG_DIR, `${path.basename(String(receiptId))}.sig`);
const relSig = (receiptId) => `${SIG_DIR.split(path.sep).join('/')}/${receiptId}.sig`;

/** Signer for the receipt writes, or null when `receipt.sign` is off. */
export function receiptSigner(root, config) {
  if (config.sign !== 'ssh') return null;
  return async (receiptId, text) => {
    if (!config.key) return { status: 'failed', reason: 'receipt.sign: ssh sem chave: defina receipt.key em .nano/project.yml ou NANO_RECEIPT_KEY' };
    const result = await sshKeygen(['-Y', 'sign', '-q', '-f', config.key, '-n', NAMESPACE], text);
    if (!result.ok || !result.stdout.includes('BEGIN SSH SIGNATURE')) return { status: 'failed', reason: result.reason ?? 'ssh-keygen não devolveu assinatura' };
    await ensureDir(path.join(root, SIG_DIR));
    await writeText(sigFile(root, receiptId), result.stdout);
    return { status: 'signed', file: relSig(receiptId) };
  };
}

async function principalsOf(file, allowed) {
  const found = await sshKeygen(['-Y', 'find-principals', '-s', file, '-f', allowed]);
  return found.ok ? found.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
}

/** { valid, principal?, reason? } of the detached signature over `text`. */
export async function verifySignature(root, receiptId, text, config) {
  const file = sigFile(root, receiptId);
  if (!(await exists(file))) return { valid: false, reason: 'sem assinatura' };
  if (!(await exists(config.allowedSigners))) return { valid: false, reason: `sem ${ALLOWED_SIGNERS.split(path.sep).join('/')} (signatários permitidos)` };
  if (text === null) return { valid: false, reason: 'registro do receipt não encontrado' };
  for (const principal of await principalsOf(file, config.allowedSigners)) {
    const result = await sshKeygen(['-Y', 'verify', '-f', config.allowedSigners, '-I', principal, '-n', NAMESPACE, '-s', file], text);
    if (result.ok) return { valid: true, principal };
  }
  return { valid: false, reason: 'assinatura não confere com o conteúdo ou com nenhum signatário permitido' };
}

/** Receipt ids that have a detached signature on disk. */
export async function signedIds(root) {
  const names = await fs.readdir(path.join(root, SIG_DIR)).catch(() => []);
  return names.filter((name) => name.endsWith('.sig')).map((name) => name.slice(0, -4)).sort();
}
