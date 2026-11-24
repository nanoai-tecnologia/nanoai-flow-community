import { latestReceipt, recordText } from './receipt-store.js';
import { verifyReceiptChain } from './receipt-chain.js';
import { signingConfig, verifySignature, signedIds } from './receipt-sign.js';
import { receiptStatement } from './receipt-statement.js';
import { CHAIN_HUMAN_STEP } from './verification.js';

// `nanoctl receipt verify` / nano_receipt action "verify" (spec 007, C3,
// RF-C3-3): walks every receipt store offline, checks every detached signature
// against .nano/policies/allowed_signers and shows the in-toto Statement of
// the newest receipt. Reads only; never repairs.

async function signatureReport(root, config) {
  const ids = await signedIds(root);
  if (!ids.length && !config.sign && !config.requireSignature) return { configured: false };
  const invalid = [];
  for (const id of ids) {
    const result = await verifySignature(root, id, await recordText(root, id), config);
    if (!result.valid) invalid.push({ receiptId: id, reason: result.reason });
  }
  return { configured: true, required: config.requireSignature, checked: ids.length, valid: ids.length - invalid.length, invalid };
}

function fixes(chain, signatures, latestUnsigned) {
  const out = [];
  if (!chain.ok) out.push(CHAIN_HUMAN_STEP);
  if (signatures.invalid?.length) out.push('assinatura inválida: confira a chave (receipt.key) e .nano/policies/allowed_signers; um receipt com assinatura inválida não prova nada');
  if (latestUnsigned) out.push('require_signature: o último receipt não tem assinatura válida; configure receipt.sign: ssh e gere um receipt novo');
  return out;
}

export async function verifyReceipts(root) {
  const [chain, config, latest] = await Promise.all([verifyReceiptChain(root), signingConfig(root), latestReceipt(root)]);
  const signatures = await signatureReport(root, config);
  const latestUnsigned = Boolean(config.requireSignature && latest && (signatures.invalid?.some((item) => item.receiptId === latest.receiptId) || !(await signedIds(root)).includes(latest.receiptId)));
  const fix = fixes(chain, signatures, latestUnsigned);
  return {
    status: fix.length ? 'failed' : 'passed', chain: chain.stores, ...(chain.broken ? { broken: chain.broken } : {}), signatures,
    latest: latest ? { receiptId: latest.receiptId, statement: receiptStatement(latest) } : null, ...(fix.length ? { fix } : {})
  };
}
