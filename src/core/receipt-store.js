import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText, exists } from './fs.js';

// Read side of the receipt store: every summary, oldest first. Shared by
// `receipt stats` and the verification gate so the layout lives in one place.

export const RECEIPTS_DIR = path.join('.nano', 'receipts');

async function summaryAt(dir, name) {
  const file = path.join(dir, name, 'summary.json');
  if (!(await exists(file))) return null;
  try { return { receiptId: name, ...JSON.parse(await readText(file)) }; } catch { return null; }
}

export async function readReceipts(root) {
  const dir = path.join(root, RECEIPTS_DIR);
  if (!(await exists(dir))) return [];
  const names = (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const summaries = await Promise.all(names.map((name) => summaryAt(dir, name)));
  return summaries.filter(Boolean);
}
