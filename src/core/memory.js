import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { readText, writeText, exists } from './fs.js';
import { readHistory } from './history.js';
import { readReceipts } from './memory-sources.js';
import { harnessOf } from './harness.js';

// Repository memory (spec 006 front 4, blueprint P5). Distilled from what really
// happened — decisions of green AND red receipts, human overrides and gates
// that keep failing — never from free text an agent wrote about itself.
//
// - Incremental: entries are added or adjusted, never dropped. Counts only grow
//   (max of stored and derived), so deleting old receipts loses nothing.
// - Deterministic: no clock. Dates come from the sources; the recency window is
//   relative to the newest receipt. Two builds over the same sources write the
//   same bytes.
// - A proposal, not a rule: nothing here is emitted. Promoting an entry to
//   rules.md, a skill or a policy takes a gate or a human (RF-26a).

const DIR = (root) => path.join(root, '.nano', 'memory');
const ENTRIES = (root) => path.join(DIR(root), 'entries.jsonl');
export const INDEX = '.nano/memory/index.md';
const INDEX_LINES = 60;
const DAY_MS = 86400000;
const RECURRING = { failures: 3, windowDays: 30 };

const day = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : null);
const idFor = (kind, key) => `m-${createHash('sha1').update(`${kind}\0${key}`).digest('hex').slice(0, 8)}`;

function upsert(map, kind, key, fields, seen) {
  const id = idFor(kind, key);
  const { source, files, toolsHash, ...rest } = fields;
  const current = map.get(id) ?? { id, kind, ...rest, files: [], sources: [], firstSeen: seen, lastSeen: seen, count: 0 };
  current.count += 1;
  if (toolsHash) current.toolsHash = toolsHash; // spec 008 06-3: newest harness wins; a drift makes the entry stale
  current.files = [...new Set([...current.files, ...(files ?? [])])].sort();
  if (source) current.sources = [...new Set([...current.sources, source])].sort();
  if (seen && (!current.firstSeen || seen < current.firstSeen)) current.firstSeen = seen;
  if (seen && (!current.lastSeen || seen > current.lastSeen)) current.lastSeen = seen;
  map.set(id, current);
  return current;
}

function decisionEntries(map, receipts) {
  for (const receipt of receipts) {
    for (const decision of receipt.decisions ?? []) {
      const entry = upsert(map, 'decision', decision.what, { what: decision.what, why: decision.why ?? null, files: decision.files, source: `receipt:${receipt.receiptId}`, toolsHash: receipt.harness?.toolsHash }, day(receipt.createdAt));
      entry.outcome = { passed: (entry.outcome?.passed ?? 0) + (receipt.status === 'passed' ? 1 : 0), failed: (entry.outcome?.failed ?? 0) + (receipt.status === 'passed' ? 0 : 1) };
    }
  }
}

function fixAfter(receipts, gate, index) {
  const passed = receipts.slice(index + 1).find((receipt) => receipt.checks?.some((check) => check.name === gate && check.status === 'passed'));
  if (!passed) return { fix: null, files: [] };
  const decisions = passed.decisions ?? [];
  const fix = decisions.length ? decisions.map((decision) => decision.what).join('; ') : `passou no receipt ${passed.receiptId}`;
  return { fix, files: decisions.flatMap((decision) => decision.files ?? []), receiptId: passed.receiptId };
}

function failureEntries(map, receipts) {
  const newest = receipts.at(-1)?.createdAt;
  const since = newest ? Date.parse(newest) - RECURRING.windowDays * DAY_MS : 0;
  const failures = new Map();
  receipts.forEach((receipt, index) => {
    if (Date.parse(receipt.createdAt) < since) return;
    for (const check of (receipt.checks ?? []).filter((item) => item.status === 'failed')) failures.set(check.name, [...(failures.get(check.name) ?? []), { receipt, index, check }]);
  });
  for (const [gate, list] of [...failures].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (list.length < RECURRING.failures) continue;
    const last = list.at(-1);
    const fix = fixAfter(receipts, gate, last.index);
    const what = `gate ${gate} falhou ${list.length}× em ${RECURRING.windowDays} dias${last.check.message ? ` (${last.check.message})` : ''}`;
    for (const item of list) upsert(map, 'recurring-failure', gate, { what, fix: fix.fix, files: fix.files, source: `receipt:${item.receipt.receiptId}`, toolsHash: item.receipt.harness?.toolsHash }, day(item.receipt.createdAt));
    Object.assign(map.get(idFor('recurring-failure', gate)), { what, fix: fix.fix });
  }
}

function overrideEntries(map, history) {
  for (const event of history.filter((item) => item.type === 'override' && typeof item.note === 'string' && item.note.trim())) {
    upsert(map, 'override', event.note.trim(), { what: event.note.trim(), source: 'history:override' }, day(event.at));
  }
}

// Spec 008 (03-4, quarantine): a run the oracle flagged as tampered never feeds
// the curated memory — neither its decisions nor its failures become experience,
// so a cheating run cannot teach the next one.
const tampered = (receipt) => (receipt.checks ?? []).some((check) => check.status === 'failed' && /^oracle:(tamper|snapshot|canary)|oracle-bypass/.test(check.name));

export function deriveEntries(receipts, history) {
  const clean = receipts.filter((receipt) => !tampered(receipt));
  const map = new Map();
  decisionEntries(map, clean);
  failureEntries(map, clean);
  overrideEntries(map, history);
  return [...map.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

async function readEntries(root) {
  if (!(await exists(ENTRIES(root)))) return [];
  return (await readText(ENTRIES(root))).split('\n').filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

// Stored fields a human may have set (status, approval) survive every build.
function merge(stored, derived) {
  return {
    ...derived, ...stored,
    what: derived.what, fix: derived.fix ?? stored.fix, outcome: derived.outcome ?? stored.outcome,
    count: Math.max(stored.count ?? 0, derived.count), files: [...new Set([...(stored.files ?? []), ...derived.files])].sort(),
    sources: [...new Set([...(stored.sources ?? []), ...derived.sources])].sort(),
    firstSeen: [stored.firstSeen, derived.firstSeen].filter(Boolean).sort()[0] ?? null,
    lastSeen: [stored.lastSeen, derived.lastSeen].filter(Boolean).sort().at(-1) ?? null
  };
}

const KEY_ORDER = ['id', 'kind', 'what', 'why', 'fix', 'files', 'sources', 'outcome', 'toolsHash', 'firstSeen', 'lastSeen', 'count', 'status', 'stale'];

// Fixed key order: the same entry always serializes to the same bytes.
function canonical(entry) {
  const extra = Object.keys(entry).filter((key) => !KEY_ORDER.includes(key)).sort();
  return Object.fromEntries([...KEY_ORDER, ...extra].filter((key) => entry[key] !== undefined).map((key) => [key, entry[key]]));
}

async function markStale(root, entry, toolsHash) {
  let stale = false;
  for (const file of entry.files ?? []) {
    if (!(await exists(path.join(root, file)))) stale = true;
  }
  // Spec 008 06-3 (experience rot): the tool surface changed since this entry
  // was learned, so the experience may not hold — mark it stale.
  if (entry.toolsHash && toolsHash && entry.toolsHash !== toolsHash) stale = true;
  return canonical({ ...entry, status: entry.status ?? 'proposed', stale });
}

function score(entry, newest) {
  const age = newest && entry.lastSeen ? Math.max(0, (Date.parse(newest) - Date.parse(entry.lastSeen)) / DAY_MS) : 0;
  return entry.count / (1 + age / RECURRING.windowDays);
}

const KIND_LABEL = { decision: 'decisão', 'recurring-failure': 'falha recorrente', override: 'correção humana' };

export function renderIndex(entries) {
  const live = entries.filter((entry) => !entry.stale);
  const newest = live.map((entry) => entry.lastSeen).filter(Boolean).sort().at(-1);
  const header = ['# Memória do repositório', '', '> Proposta, não regra: gerada por `nanoctl memory build` de receipts e overrides. Nada aqui entra no contexto emitido sem gate ou aprovação humana. Detalhes em `entries.jsonl`.', ''];
  const ranked = [...live].sort((a, b) => score(b, newest) - score(a, newest) || (a.id < b.id ? -1 : 1));
  const lines = ranked.map((entry) => `- [${KIND_LABEL[entry.kind] ?? entry.kind}] ${entry.what}${entry.fix ? ` → ${entry.fix}` : ''} (${entry.id}, ${entry.count}×)`);
  const body = lines.length ? lines : ['- Nenhuma entrada ainda.'];
  const room = INDEX_LINES - header.length - 1;
  const shown = body.length > room ? [...body.slice(0, room - 1), `- … mais ${body.length - room + 1} entradas em entries.jsonl`] : body;
  return `${[...header, ...shown].join('\n')}\n`;
}

function skipped(reason) {
  return { status: 'skipped', reason, added: 0, updated: 0, expired: 0, entries: 0, index: INDEX };
}

// Merge stored and derived, then re-mark every entry stale against the current
// tool surface (spec 008 06-3). Kept apart so memoryBuild stays within size.
async function resolveEntries(root, receipts, history, stored) {
  const derived = new Map(deriveEntries(receipts, history).map((entry) => [entry.id, entry]));
  const kept = stored.map((entry) => (derived.has(entry.id) ? merge(entry, derived.get(entry.id)) : entry));
  const added = [...derived.values()].filter((entry) => !stored.some((item) => item.id === entry.id));
  const toolsHash = (await harnessOf(root).catch(() => ({}))).toolsHash ?? null;
  const next = await Promise.all([...kept, ...added].map((entry) => markStale(root, entry, toolsHash)));
  return { next, added };
}

export async function memoryBuild(root) {
  const receipts = await readReceipts(root);
  const history = await readHistory(root).catch(() => []);
  const stored = await readEntries(root);
  if (!receipts.length && !history.some((item) => item.type === 'override') && !stored.length) {
    // The emitted rules point at the index: it exists even while empty.
    if (!(await exists(path.join(root, INDEX)))) await writeText(path.join(root, INDEX), renderIndex([]));
    return skipped('nenhum receipt nem override para destilar');
  }
  const { next, added } = await resolveEntries(root, receipts, history, stored);
  const serialize = (list) => list.map((entry) => JSON.stringify(entry)).join('\n');
  const updated = next.slice(0, stored.length).filter((entry, index) => JSON.stringify(entry) !== JSON.stringify(stored[index])).length;
  await fs.mkdir(DIR(root), { recursive: true });
  await writeText(ENTRIES(root), next.length ? `${serialize(next)}\n` : '');
  await writeText(path.join(root, INDEX), renderIndex(next));
  return { status: 'built', added: added.length, updated, expired: next.filter((entry, index) => entry.stale && !(stored[index]?.stale)).length, entries: next.length, index: INDEX };
}
