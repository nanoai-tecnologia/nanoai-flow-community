import path from 'node:path';
import { promises as fs, createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { readText, writeText, exists, ensureDir } from './fs.js';
import { readProject } from './config.js';
import { LAYOUTS, receiptLine, expandLine } from './receipt-format.js';
import { RECEIPTS_DIR, JSONL, lineLink, lineTexts, folderTexts, nextLink, unlinked, isChained, writeHead, withChainLock } from './receipt-chain.js';

// Receipt store (spec 006 frente 5, RF-27, RF-29, RF-29a). Receipts live as one
// compact line each in .nano/receipts/receipts.jsonl (default) and/or as a
// folder per receipt (layout dir|both). Readers always look at both, so
// switching the layout can neither hide nor invent a verification proof.
// Spec 007 (C3): every write is linked into the store's hash chain.

export { RECEIPTS_DIR, JSONL };
const CHAIN_SCHEMA = '1.3';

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

// Appends one line linked to the previous one (spec 007, RF-C3-2): `line` is a
// receipt as JSON; link fields it carries are replaced. `options.sign(id, text)`
// signs the exact bytes before they land (RF-C3-4).
export async function appendReceiptLine(root, line, options = {}) {
  const dir = path.join(root, RECEIPTS_DIR);
  await ensureDir(dir);
  return withChainLock(root, async () => {
    const record = { ...unlinked(JSON.parse(line)), ...(await lineLink(dir)) };
    const text = JSON.stringify(record);
    const signature = options.sign ? await options.sign(record.receiptId, text) : null;
    await fs.appendFile(path.join(dir, JSONL), `${text}\n`, 'utf8');
    await writeHead(root, 'jsonl', text);
    return { record, signature };
  });
}

// Folder layout: summary.json linked to the previous folder, in receiptId order.
export async function writeFolderSummary(root, summary, options = {}) {
  const dir = path.join(root, RECEIPTS_DIR);
  return withChainLock(root, async () => {
    const record = { ...unlinked(summary), ...nextLink((await folderTexts(dir)).map((item) => item.text)) };
    const text = `${JSON.stringify(record, null, 2)}\n`;
    const signature = options.sign ? await options.sign(record.receiptId, text) : null;
    await ensureDir(path.join(dir, record.receiptId));
    await writeText(path.join(dir, record.receiptId, 'summary.json'), text);
    await writeHead(root, 'dir', text);
    return { record, signature };
  });
}

const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** Exact stored bytes of a receipt: its line, else its summary.json (what a signature covers). */
export async function recordText(root, receiptId) {
  const dir = path.join(root, RECEIPTS_DIR);
  const line = (await lineTexts(dir)).findLast((text) => text.includes(receiptId) && parsed(text)?.receiptId === receiptId);
  return line ?? (await folderTexts(dir)).find((item) => item.id === receiptId)?.text ?? null;
}

async function folderChecks(dir, name) {
  const file = path.join(dir, name, 'checks.json');
  if (!(await exists(file))) return null;
  try { return JSON.parse(await readText(file)); } catch { return null; }
}

// RF-C3-7: a file with legacy lines only gets a `chainStart` marker (a line
// with no receiptId, which readers skip). No legacy line is rewritten.
async function anchorLegacy(root, dir) {
  return withChainLock(root, async () => {
    const texts = await lineTexts(dir);
    if (!texts.length || texts.some((text) => isChained(parsed(text)))) return null;
    const marker = { schemaVersion: CHAIN_SCHEMA, ...nextLink(texts) };
    const text = JSON.stringify(marker);
    await fs.appendFile(path.join(dir, JSONL), `${text}\n`, 'utf8');
    await writeHead(root, 'jsonl', text);
    return marker.chainStart;
  });
}

// Converts receipt folders into chained JSONL lines and anchors a legacy-only
// file. Idempotent: a receipt already in the JSONL is skipped. Never deletes a
// folder, never rewrites a line.
export async function migrateReceipts(root) {
  const dir = path.join(root, RECEIPTS_DIR);
  if (!(await exists(dir))) return { migrated: 0, skipped: 0 };
  const known = new Set((await lineReceipts(dir)).map((item) => item.receiptId));
  let migrated = 0;
  for (const summary of (await folderReceipts(dir)).sort((a, b) => a.receiptId.localeCompare(b.receiptId))) {
    if (known.has(summary.receiptId)) continue;
    await appendReceiptLine(root, receiptLine(unlinked(summary), await folderChecks(dir, summary.receiptId)));
    migrated += 1;
  }
  const chainStart = migrated ? null : await anchorLegacy(root, dir);
  return { migrated, skipped: known.size, file: `${RECEIPTS_DIR.split(path.sep).join('/')}/${JSONL}`, ...(chainStart ? { chainStart } : {}) };
}
