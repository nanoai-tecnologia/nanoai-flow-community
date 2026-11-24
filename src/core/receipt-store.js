import path from 'node:path';
import { promises as fs, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { readText, exists, ensureDir } from './fs.js';
import { readProject } from './config.js';
import { LAYOUTS, receiptLine, expandLine } from './receipt-format.js';

// Receipt store (spec 006 frente 5, RF-27, RF-29, RF-29a). Receipts live as one
// compact line each in .nano/receipts/receipts.jsonl (default) and/or as a
// folder per receipt (layout dir|both). Readers always look at both, so
// switching the layout can neither hide nor invent a verification proof.

export const RECEIPTS_DIR = path.join('.nano', 'receipts');
export const JSONL = 'receipts.jsonl';

// Spec 006 names the key `receipt.layout`; the code shipped `receipts.layout`.
// Both are accepted and `receipts.layout` wins when a project declares both.
export async function receiptLayout(root) {
  const project = await readProject(root);
  const layout = project?.receipts?.layout ?? project?.receipt?.layout;
  return LAYOUTS.includes(layout) ? layout : 'jsonl';
}

async function summaryAt(dir, name) {
  const file = path.join(dir, name, 'summary.json');
  if (!(await exists(file))) return null;
  try { return { receiptId: name, ...JSON.parse(await readText(file)) }; } catch { return null; }
}

async function folderReceipts(dir) {
  const names = (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  return (await Promise.all(names.map((name) => summaryAt(dir, name)))).filter(Boolean);
}

// Streams the JSONL: constant memory however many receipts there are.
async function lineReceipts(dir) {
  const file = path.join(dir, JSONL);
  if (!(await exists(file))) return [];
  const out = [];
  const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    try { out.push(expandLine(JSON.parse(line))); } catch { /* a torn line never hides the others */ }
  }
  return out;
}

export async function readReceipts(root) {
  const dir = path.join(root, RECEIPTS_DIR);
  if (!(await exists(dir))) return [];
  const byId = new Map();
  for (const receipt of [...(await lineReceipts(dir)), ...(await folderReceipts(dir))]) {
    if (receipt.receiptId && !byId.has(receipt.receiptId)) byId.set(receipt.receiptId, receipt);
  }
  return [...byId.values()].sort((a, b) => String(a.receiptId).localeCompare(String(b.receiptId)));
}

export async function latestReceipt(root) {
  return (await readReceipts(root)).at(-1) ?? null;
}

export async function appendReceiptLine(root, line) {
  const dir = path.join(root, RECEIPTS_DIR);
  await ensureDir(dir);
  await fs.appendFile(path.join(dir, JSONL), `${line}\n`, 'utf8');
}

async function folderChecks(dir, name) {
  const file = path.join(dir, name, 'checks.json');
  if (!(await exists(file))) return null;
  try { return JSON.parse(await readText(file)); } catch { return null; }
}

// Converts receipt folders into JSONL lines. Idempotent: a receipt already in
// the JSONL is skipped. Never deletes a folder.
export async function migrateReceipts(root) {
  const dir = path.join(root, RECEIPTS_DIR);
  if (!(await exists(dir))) return { migrated: 0, skipped: 0 };
  const known = new Set((await lineReceipts(dir)).map((item) => item.receiptId));
  let migrated = 0;
  for (const summary of (await folderReceipts(dir)).sort((a, b) => a.receiptId.localeCompare(b.receiptId))) {
    if (known.has(summary.receiptId)) continue;
    await appendReceiptLine(root, receiptLine(summary, await folderChecks(dir, summary.receiptId)));
    migrated += 1;
  }
  return { migrated, skipped: known.size, file: `${RECEIPTS_DIR.split(path.sep).join('/')}/${JSONL}` };
}
