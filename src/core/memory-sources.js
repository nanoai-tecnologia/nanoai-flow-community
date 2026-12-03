import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, exists } from './fs.js';

// Receipts as the memory reads them: the per-receipt folders of today and,
// when it exists, the one-line-per-receipt `receipts.jsonl` of the format front
// (spec 006 front 5). A receipt present in both counts once.

const RECEIPTS = (root) => path.join(root, '.nano', 'receipts');

function normalize(raw) {
  if (!raw || typeof raw.receiptId !== 'string' || typeof raw.createdAt !== 'string') return null;
  const decisions = Array.isArray(raw.decisions) ? raw.decisions.filter((item) => typeof item?.what === 'string' && item.what.trim()) : [];
  return {
    receiptId: raw.receiptId, status: raw.status, createdAt: raw.createdAt,
    // Spec 008 06-3: the harness tools hash so memory can rot when it changes.
    ...(typeof raw.harness?.toolsHash === 'string' ? { harness: { toolsHash: raw.harness.toolsHash } } : {}),
    checks: Array.isArray(raw.checks) ? raw.checks.map(({ name, status, message }) => ({ name, status, message })) : [],
    decisions: decisions.map((item) => ({ what: item.what.trim(), why: typeof item.why === 'string' ? item.why : null, files: Array.isArray(item.files) ? item.files.filter((file) => typeof file === 'string') : [] }))
  };
}

async function folderReceipts(dir) {
  const entries = (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory());
  const found = [];
  for (const entry of entries) {
    try { found.push(JSON.parse(await readText(path.join(dir, entry.name, 'summary.json')))); } catch { /* not a receipt */ }
  }
  return found;
}

async function lineReceipts(dir) {
  const file = path.join(dir, 'receipts.jsonl');
  if (!(await exists(file))) return [];
  return (await readText(file)).split('\n').filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

export async function readReceipts(root) {
  const dir = RECEIPTS(root);
  if (!(await exists(dir))) return [];
  const byId = new Map();
  for (const raw of [...await lineReceipts(dir), ...await folderReceipts(dir)]) {
    const receipt = normalize(raw);
    if (receipt) byId.set(receipt.receiptId, receipt);
  }
  return [...byId.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : (a.receiptId < b.receiptId ? -1 : 1)));
}
