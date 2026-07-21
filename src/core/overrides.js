import path from 'node:path';
import { promises as fs } from 'node:fs';
import { exists } from './fs.js';
import { appendHistory, readHistory } from './history.js';

// Backtest de overrides (white paper MS 2024): cada correção humana em output
// de agente pós-receipt vira evento. Taxa alta = contexto/gates precisam melhorar.

export async function logOverride(root, note) {
  await appendHistory(root, { type: 'override', note });
  return overrideStats(root);
}

async function countReceipts(root) {
  const dir = path.join(root, '.nano', 'receipts');
  if (!(await exists(dir))) return 0;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory()).length;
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
