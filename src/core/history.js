import path from 'node:path';
import { readText, writeText, exists } from './fs.js';

const FILE = (root) => path.join(root, '.nano', 'history.jsonl');

export async function appendHistory(root, entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  const current = (await exists(FILE(root))) ? await readText(FILE(root)) : '';
  await writeText(FILE(root), `${current}${line}\n`);
  return { file: FILE(root) };
}

export async function readHistory(root) {
  if (!(await exists(FILE(root)))) return [];
  return (await readText(FILE(root))).split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

export async function trend(root, key = 'score') {
  const history = await readHistory(root);
  if (history.length < 2) return null;
  const previous = history[history.length - 2][key];
  const current = history[history.length - 1][key];
  const delta = current - previous;
  return { previous, current, delta, arrow: delta > 0 ? '▲' : delta < 0 ? '▼' : '=' };
}
