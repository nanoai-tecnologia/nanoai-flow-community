import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { readText, writeText, ensureDir } from './fs.js';

// Hash chain of receipts (spec 007, C3, RF-C3-2, RF-C3-7). Every record carries
// `prev` = sha256 of the previous record's bytes as stored (genesis: null): a
// line of receipts.jsonl, or a summary.json in receiptId order for the folder
// layout — each store is its own chain. Legacy records (receipt <= 1.2, no
// `prev`) stay readable; the first chained record after them carries
// `chainStart`, the count and digest of every legacy byte, so editing them
// later breaks the chain too. History is never rewritten.
//
// Zero secret: anyone with a shell can recompute these hashes. The chain
// detects edited, removed or inserted history and inconsistent records; only a
// signature (receipt-sign.js) adds authorship. The engine also keeps the hash of
// the last record it wrote (HEAD_FILE), so an edit of the newest record — the
// one the verification proof reads — does not slip past a chain with nothing
// after it.

export const RECEIPTS_DIR = path.join('.nano', 'receipts');
export const JSONL = 'receipts.jsonl';
const HEAD_FILE = path.join('.nano', 'state', 'receipt-chain.json');
const LOCK_FILE = path.join('.nano', 'state', 'receipt-chain.lock');
const LOCK_STALE_MS = 30000;
const LOCK_WAIT_MS = 25;
const TAIL_CHUNK = 65536;

export const PREV_MISMATCH = 'prev não confere com o registro anterior: histórico editado, removido ou inserido antes deste ponto';
export const HEAD_MISMATCH = 'o último registro difere do que o engine gravou (editado, removido ou truncado depois de gravado)';

export const linkHash = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
export const isChained = (value) => Boolean(value) && typeof value === 'object' && Object.hasOwn(value, 'prev');
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const recordText = (raw) => raw.replace(/\r$/, '');

export function legacyAnchor(texts) {
  return { lines: texts.length, digest: linkHash(texts.map((text) => `${text}\n`).join('')) };
}

/** Link fields of the record that follows `texts` (the store, in order). */
export function nextLink(texts) {
  if (!texts.length) return { prev: null };
  const prev = linkHash(texts.at(-1));
  return texts.some((text) => isChained(parse(text))) ? { prev } : { prev, chainStart: legacyAnchor(texts) };
}

/** A record without the link fields of another store or an earlier write. */
export function unlinked(record) {
  const { prev, chainStart, ...rest } = record;
  return rest;
}

function anchorProblem(anchor, legacy) {
  if (!anchor) return 'primeiro registro encadeado sem chainStart depois de registros legados';
  const expected = legacyAnchor(legacy);
  return anchor.lines === expected.lines && anchor.digest === expected.digest ? null : 'chainStart não confere com os registros legados (histórico legado editado)';
}

// Before the chain starts: legacy records pass; the first chained one must
// link to the record before it and anchor every legacy byte.
function openProblem(value, texts, index) {
  if (!isChained(value)) return null;
  if (value.prev !== (index ? linkHash(texts[index - 1]) : null)) return PREV_MISMATCH;
  if (!index) return value.chainStart ? 'chainStart sem registros legados antes dele' : null;
  return anchorProblem(value.chainStart, texts.slice(0, index));
}

function linkProblem(value, texts, index) {
  if (!value) return 'registro ilegível depois do início da cadeia';
  if (!isChained(value)) return 'registro sem cadeia depois do início da cadeia';
  if (value.prev !== linkHash(texts[index - 1])) return PREV_MISMATCH;
  return value.chainStart ? 'chainStart no meio da cadeia: recomeço silencioso' : null;
}

/** Walks one store. `broken.position` is 1-based. */
export function walkChain(texts) {
  let start = -1;
  for (let index = 0; index < texts.length; index += 1) {
    const value = parse(texts[index]);
    const problem = start < 0 ? openProblem(value, texts, index) : linkProblem(value, texts, index);
    if (problem) return { ok: false, records: texts.length, broken: { position: index + 1, receiptId: value?.receiptId ?? null, reason: problem } };
    if (start < 0 && isChained(value)) start = index;
  }
  return { ok: true, records: texts.length, legacy: start < 0 ? texts.length : start, head: texts.length ? linkHash(texts.at(-1)) : null };
}

/** Raw non-empty lines of receipts.jsonl. */
export async function lineTexts(dir) {
  return (await readText(path.join(dir, JSONL), '')).split('\n').map(recordText).filter((line) => line.trim());
}

/** summary.json texts of the receipt folders, in receiptId order. */
export async function folderTexts(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  const texts = await Promise.all(names.map((name) => fs.readFile(path.join(dir, name, 'summary.json'), 'utf8').then((text) => ({ id: name, text }), () => null)));
  return texts.filter(Boolean);
}

async function readTail(handle, size, chunk) {
  const start = Math.max(0, size - chunk);
  const buffer = Buffer.alloc(size - start);
  await handle.read(buffer, 0, buffer.length, start);
  return { start, body: buffer.toString('utf8').replace(/[\r\n]+$/, '') };
}

/** Last non-empty line of a file, read from its end (constant memory). */
export async function lastLine(file) {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    for (let chunk = TAIL_CHUNK; ; chunk *= 4) {
      const { start, body } = await readTail(handle, size, chunk);
      const cut = body.lastIndexOf('\n');
      if (cut >= 0 || start === 0) return recordText(body.slice(cut + 1)) || null;
    }
  } finally {
    await handle.close();
  }
}

/** Link of the next line: the last line answers unless the file is all legacy. */
export async function lineLink(dir) {
  const last = await lastLine(path.join(dir, JSONL));
  if (!last) return { prev: null };
  return isChained(parse(last)) ? { prev: linkHash(last) } : nextLink(await lineTexts(dir));
}

export async function readHead(root) {
  try { return JSON.parse(await readText(path.join(root, HEAD_FILE), '{}')); } catch { return {}; }
}

export async function writeHead(root, store, text) {
  await writeText(path.join(root, HEAD_FILE), `${JSON.stringify({ ...(await readHead(root)), [store]: linkHash(text) })}\n`);
}

async function takeLock(file) {
  for (;;) {
    try {
      await (await fs.open(file, 'wx')).close();
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const stat = await fs.stat(file).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > LOCK_STALE_MS) await fs.rm(file, { force: true });
      else await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS));
    }
  }
}

/** Serializes chain writes: two receipts at once must not fork the chain. */
export async function withChainLock(root, run) {
  const file = path.join(root, LOCK_FILE);
  await ensureDir(path.dirname(file));
  await takeLock(file);
  try { return await run(); } finally { await fs.rm(file, { force: true }); }
}

function headCheck(walk, expected, texts) {
  if (!walk.ok || !expected || expected === walk.head) return walk;
  return { ...walk, ok: false, broken: { position: texts.length, receiptId: parse(texts.at(-1))?.receiptId ?? null, reason: HEAD_MISMATCH } };
}

/** Walks every store offline. `broken` names the first broken link. */
export async function verifyReceiptChain(root) {
  const dir = path.join(root, RECEIPTS_DIR);
  const head = await readHead(root);
  const stores = {};
  const sources = [['jsonl', await lineTexts(dir)], ['dir', (await folderTexts(dir)).map((item) => item.text)]];
  for (const [store, texts] of sources) if (texts.length) stores[store] = headCheck(walkChain(texts), head[store], texts);
  const failed = Object.entries(stores).find(([, result]) => !result.ok);
  return { ok: !failed, stores, ...(failed ? { broken: { store: failed[0], ...failed[1].broken } } : {}) };
}
