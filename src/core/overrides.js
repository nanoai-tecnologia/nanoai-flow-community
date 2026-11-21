import path from 'node:path';
import { promises as fs } from 'node:fs';
import { exists } from './fs.js';
import { appendHistory, readHistory } from './history.js';
import { readReceipts } from './receipt-store.js';

// Override backtest (MS 2024 white paper): every human correction on agent
// output after the receipt becomes an event. A high rate means context/gates
// need improving.

// `issue` + `finding` (`<kind>:<file>` of oracle:tamper, or `tier:<tier>`)
// turn the override into the human release of that one finding (spec 005,
// RF-18 and RF-26). Without them it is the classic post-receipt correction.
export async function logOverride(root, note, scope = {}) {
  const extra = { ...(scope.issue ? { issue: String(scope.issue) } : {}), ...(scope.finding ? { finding: String(scope.finding) } : {}) };
  await appendHistory(root, { type: 'override', note, ...extra });
  return overrideStats(root);
}

// Folders (layout dir) plus JSONL lines of receipts without a folder.
async function countReceipts(root) {
  const dir = path.join(root, '.nano', 'receipts');
  if (!(await exists(dir))) return 0;
  const folders = (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  const names = new Set(folders);
  const lines = (await readReceipts(root)).filter((receipt) => !names.has(receipt.receiptId));
  return folders.length + lines.length;
}

export async function overrideStats(root) {
  const overrides = (await readHistory(root)).filter((e) => e.type === 'override');
  const receipts = await countReceipts(root);
  return {
    overrides: overrides.length,
    receipts,
    rate: receipts ? Number((overrides.length / receipts).toFixed(2)) : null,
    last: overrides.at(-1)?.note ?? null
  };
}
