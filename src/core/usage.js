import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fsp } from 'node:fs';
import { readText, exists, ensureDir } from './fs.js';
import { readProject } from './config.js';
import { priceUsage } from './pricing.js';

// Usage per task (spec 005, RF-07..RF-10, RNF-02, RNF-03). The engine never
// measures tokens itself (zero-token, neutral): it reads what the host already
// recorded, through opt-in adapters declared in .nano/project.yml. Only numbers
// and model ids are kept — never message content, code or absolute paths.

export const ADAPTERS = ['none', 'file', 'transcript-jsonl'];
// Written by the Stop hook (cc-hooks.js): { path } of the host transcript.
// Local bookkeeping (.nano/state/, outside git); the path never reaches a receipt.
export const TRANSCRIPT_POINTER = '.nano/state/transcript.json';
const ENABLE = 'declare usage.adapter (file | transcript-jsonl) em .nano/project.yml';

const TRANSCRIPT_DEFAULTS = {
  role_key: 'message.role', role_value: 'assistant', model_key: 'message.model', usage_key: 'message.usage',
  id_key: 'message.id', content_key: 'message.content', tool_type: 'tool_use', timestamp_key: 'timestamp',
  fields: { input: 'input_tokens', output: 'output_tokens', cacheRead: 'cache_read_input_tokens', cacheWrite: 'cache_creation_input_tokens' }
};

// Spec 007, RF-A2-4: a pause longer than the prompt-cache TTL makes the next
// turn pay the cache write again.
export const CACHE_TTL_SECONDS = 300;

const TOKEN_KEYS = ['input', 'output', 'cacheRead', 'cacheWrite'];
const emptyTokens = () => Object.fromEntries(TOKEN_KEYS.map((key) => [key, 0]));
const num = (value) => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : 0);

export function dig(object, dotted) {
  return String(dotted ?? '').split('.').filter(Boolean).reduce((value, key) => (value == null ? undefined : value[key]), object);
}

export async function usageConfig(root) {
  const usage = (await readProject(root))?.usage ?? {};
  const transcript = { ...TRANSCRIPT_DEFAULTS, ...(usage.transcript ?? {}) };
  transcript.fields = { ...TRANSCRIPT_DEFAULTS.fields, ...(usage.transcript?.fields ?? {}) };
  const ttl = Number(usage.cache_ttl_seconds);
  return { adapter: ADAPTERS.includes(usage.adapter) ? usage.adapter : 'none', transcript, cacheTtlSeconds: ttl > 0 ? ttl : CACHE_TTL_SECONDS };
}

// `turns`: [turn number, epoch ms] of each turn that carries a time. Without
// any time the adapter gives no clock: no field at all (absent, not empty).
export function coldCacheGaps(turns, ttlSeconds = CACHE_TTL_SECONDS) {
  if (!turns.length) return {};
  const gaps = [];
  for (let i = 1; i < turns.length; i += 1) {
    const pauseS = Math.round((turns[i][1] - turns[i - 1][1]) / 1000);
    if (pauseS > ttlSeconds) gaps.push({ afterTurn: turns[i - 1][0], pauseS });
  }
  return { coldCacheGaps: gaps };
}

// Adapter `file`: optional `turnTimes` (ISO, one per turn).
function fileTurnTimes(raw) {
  const times = Array.isArray(raw.turnTimes) ? raw.turnTimes : [];
  return times.map((at, index) => [index + 1, Date.parse(at)]).filter(([, at]) => Number.isFinite(at));
}

function sumTokens(target, tokens) {
  for (const key of TOKEN_KEYS) target[key] += num(tokens?.[key]);
  return target;
}

// Neutral format (adapter `file`): { models, turns, toolCalls, tokens, perModel? }.
export function normalizeUsage(raw = {}, source) {
  const models = (Array.isArray(raw.models) ? raw.models : []).map(String).filter(Boolean);
  const perModel = {};
  for (const [model, tokens] of Object.entries(raw.perModel ?? {})) perModel[model] = sumTokens(emptyTokens(), tokens);
  if (!Object.keys(perModel).length && models.length === 1) perModel[models[0]] = sumTokens(emptyTokens(), raw.tokens);
  return { source, models: [...new Set([...models, ...Object.keys(perModel)])], turns: num(raw.turns), toolCalls: num(raw.toolCalls), tokens: sumTokens(emptyTokens(), raw.tokens), perModel };
}

async function fileAdapter(root, ttlSeconds) {
  const file = path.join(root, '.nano', 'usage.json');
  if (!(await exists(file))) return { usage: null, reason: 'adapter file sem .nano/usage.json' };
  try {
    const raw = JSON.parse(await readText(file));
    return { usage: { ...normalizeUsage(raw, 'file'), ...coldCacheGaps(fileTurnTimes(raw), ttlSeconds), session: null } };
  } catch (error) {
    return { usage: null, reason: `.nano/usage.json inválido: ${error.message}` };
  }
}

function assistantEntry(entry, map) {
  if (dig(entry, map.role_key) !== map.role_value) return null;
  const usage = dig(entry, map.usage_key) ?? {};
  const tokens = Object.fromEntries(TOKEN_KEYS.map((key) => [key, num(usage[map.fields[key]])]));
  const content = dig(entry, map.content_key);
  const tools = Array.isArray(content) ? content.filter((item) => item?.type === map.tool_type).length : 0;
  const time = map.timestamp_key ? dig(entry, map.timestamp_key) : undefined;
  return { id: dig(entry, map.id_key), model: dig(entry, map.model_key), tokens, tools, at: typeof time === 'string' || typeof time === 'number' ? new Date(time).getTime() : NaN };
}

function accumulate(state, item) {
  state.toolCalls += item.tools;
  if (item.id && state.seen.has(item.id)) return;
  if (item.id) state.seen.add(item.id);
  state.turns += 1;
  if (Number.isFinite(item.at)) state.times.push([state.turns, item.at]);
  const model = item.model ? String(item.model) : 'desconhecido';
  state.perModel[model] = sumTokens(state.perModel[model] ?? emptyTokens(), item.tokens);
  sumTokens(state.tokens, item.tokens);
}

// Streams the JSONL (RNF-06): constant memory whatever the transcript size.
function consumeLine(state, line, map) {
  if (!line.trim()) return;
  let entry;
  try { entry = JSON.parse(line); } catch { return; }
  const item = assistantEntry(entry, map);
  if (item) accumulate(state, item);
}

// Streams the JSONL in 1 MB chunks (RNF-06): constant memory whatever the
// transcript size, and cheaper than a line-by-line reader.
export async function readTranscript(file, map = TRANSCRIPT_DEFAULTS, ttlSeconds = CACHE_TTL_SECONDS) {
  const state = { turns: 0, toolCalls: 0, tokens: emptyTokens(), perModel: {}, seen: new Set(), times: [] };
  let rest = '';
  for await (const chunk of createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 })) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) consumeLine(state, line, map);
  }
  consumeLine(state, rest, map);
  return { source: 'transcript-jsonl', models: Object.keys(state.perModel), turns: state.turns, toolCalls: state.toolCalls, tokens: state.tokens, perModel: state.perModel, ...coldCacheGaps(state.times, ttlSeconds) };
}

// Opaque session id: lets stats keep the latest cumulative read of a transcript
// without ever storing its path.
const sessionOf = (file) => createHash('sha256').update(path.resolve(file)).digest('hex').slice(0, 16);

// Transcript the Stop hook recorded; undefined when missing or unreadable.
async function hostTranscript(root) {
  try {
    const recorded = JSON.parse(await readText(path.join(root, TRANSCRIPT_POINTER)))?.path;
    return typeof recorded === 'string' && recorded ? recorded : undefined;
  } catch {
    return undefined;
  }
}

async function transcriptAdapter(file, config) {
  if (!file) return { usage: null, reason: 'adapter transcript-jsonl sem transcript: passe --usage-from <arquivo> (ou usageFrom) ou instale o hook Stop' };
  if (!(await exists(file))) return { usage: null, reason: 'transcript informado não existe' };
  return { usage: { ...(await readTranscript(file, config.transcript, config.cacheTtlSeconds)), session: sessionOf(file) } };
}

async function readAdapter(root, config, options) {
  if (config.adapter === 'file') return fileAdapter(root, config.cacheTtlSeconds);
  if (config.adapter === 'transcript-jsonl') return transcriptAdapter(options.usageFile ?? await hostTranscript(root), config);
  return { usage: null, reason: `sem adapter de uso: ${ENABLE}` };
}

// { usage, usageReason?, usageWarnings }: never throws, never fails the receipt.
export async function collectUsage(root, options = {}) {
  const config = await usageConfig(root);
  const { usage, reason } = await readAdapter(root, config, options);
  if (!usage) return { usage: null, usageReason: reason, usageWarnings: [] };
  const { cost, warnings } = await priceUsage(root, usage);
  const { perModel, ...rest } = usage;
  return { usage: { ...rest, attempts: options.attempts ?? 1, cost, ...(options.issue ? { issue: options.issue } : {}), ...(options.tier ? { tier: options.tier } : {}) }, usageWarnings: warnings };
}

// `.nano/usage.json` is an increment: once a receipt records it, it moves to
// .nano/state/ so the next receipt does not count the same usage twice.
export async function consumeUsageFile(root) {
  const source = path.join(root, '.nano', 'usage.json');
  if (!(await exists(source))) return;
  await ensureDir(path.join(root, '.nano', 'state'));
  await fsp.rename(source, path.join(root, '.nano', 'state', 'usage.consumed.json'));
}
