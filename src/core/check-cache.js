import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { readProject } from './config.js';
import { treeState } from './tree-state.js';
import { progress } from './progress.js';
import { judgedFor, judgedOf, measuredJudged, standing, readsGit } from './judged-tree.js';

// Check result cache by content (spec 007, B1, RF-B1-1..RF-B1-7). A green
// result of a catalogued command is stored under a key that names everything
// the result depends on: the command, its command line, the content it can
// reach and the toolchain. The same key later answers without running the
// command again, across sessions and invocations. Red results are never
// stored: a failure is always re-checked. Invalidation is by key only.
//
// Content identity: what the project commands judge (scope `tree`,
// judged-tree.js: the repository without bookkeeping, criteria marks, board
// and notes, HEAD left out; the `stateId` without git), or, for the affected
// subset, what the import graph says the selected tests can reach (scope
// `graph`, affected-run.js). A sampled share of hits runs again anyway: a
// stale cache is common in CI (27% of projects), so the engine checks its own.

export const CACHE_DIR = path.join('.nano', 'cache', 'check-results');
export const TREE_STATE = '\0treeState';
// Set on a check's memo when a cached green must not answer: a CI round exists
// because CI went red, and a local green for the same tree would hide it.
export const FRESH = '\0cacheFresh';
const DEFER = '\0cacheDefer';
const PENDING = '\0cachePending';
const HITS = '\0cacheHits';
const STALE = '\0cacheStale';
export const VERIFY_RATE_DEFAULT = 0.1;
const OUTPUT_TAIL = 20000;
const ENV = ['NODE_ENV', 'NODE_OPTIONS', 'CI', 'TZ'];
const LOCKFILES = [
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'composer.lock',
  'go.sum', 'Cargo.lock', 'poetry.lock', 'Pipfile.lock', 'Gemfile.lock', 'uv.lock'
];

const sha = (value) => createHash('sha256').update(value).digest('hex');

/** `resources.check_cache` (default on) and `resources.cache_verify_rate` (0..1). */
export function cacheSettings(project) {
  const raw = project?.resources && typeof project.resources === 'object' ? project.resources : {};
  const rate = Number(raw.cache_verify_rate);
  const verifyRate = raw.cache_verify_rate !== undefined && Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : VERIFY_RATE_DEFAULT;
  return { enabled: raw.check_cache !== false, verifyRate };
}

// Only `safe` commands, never one that needs a human. `audit` judges the tree
// against an advisory database that lives outside it: off unless `cache: true`.
export function cacheable(name, command) {
  if (command?.safe !== true || command.destructive || command.requires_approval || command.cache === false) return false;
  return (name !== 'audit' && !readsGit(command)) || command.cache === true;
}

async function lockfileHash(root, file) {
  try { return `${file}:${sha(await fs.readFile(path.join(root, file)))}`; } catch { return null; }
}

/** Toolchain identity: runtime, platform, lockfiles at the root and the env that changes test runs. */
export async function toolchainId(root) {
  const locks = (await Promise.all(LOCKFILES.map((file) => lockfileHash(root, file)))).filter(Boolean);
  const env = ENV.map((name) => `${name}=${process.env[name] ?? ''}`);
  return sha([process.version, process.platform, process.arch, ...locks, ...env].join('\n'));
}

export function cacheKey({ name, commandLine, scope, content, toolchain }) {
  return `sha256:${sha(JSON.stringify([name, commandLine, scope, content, toolchain]))}`;
}

/** Key of a full-tree result for the current tree, `stateId` (RF-B1-8: what the verification proof compares). */
export async function treeKey(root, name, commandLine, stateId, content) {
  return cacheKey({ name, commandLine, scope: 'tree', content: content ?? await judgedFor(root, stateId), toolchain: await toolchainId(root) });
}

/** Deterministic sample: the n-th reuse of a key is re-run when its hash falls under `rate`. */
export function shouldVerify(key, uses, rate) {
  if (rate >= 1) return true;
  if (!(rate > 0)) return false;
  return parseInt(sha(`${key}#${uses}`).slice(0, 8), 16) / 0x100000000 < rate;
}

const entryFile = (root, key) => path.join(root, CACHE_DIR, `${key.replace(/^sha256:/, '')}.json`);

// Spec 007 C3 (RF-C3-8): content seal of an entry (mutable counters left out).
// No secret: it rejects an entry edited by hand, not one forged with the seal
// recomputed; the receipt pins it and the strict proof refuses cached results.
const seal = (entry) => `sha256:${sha(JSON.stringify([entry.key, entry.command, entry.commandLine, entry.scope, entry.at, entry.result]))}`;

async function readEntry(root, key) {
  try {
    const entry = JSON.parse(await fs.readFile(entryFile(root, key), 'utf8'));
    return entry?.key === key && entry.result?.ok === true && entry.digest === seal(entry) ? entry : null;
  } catch {
    return null;
  }
}

/** The entry a receipt relied on still exists with the same content seal. */
export async function entryIntact(root, key, digest) {
  return (await readEntry(root, key))?.digest === digest;
}

// Write-then-rename: a concurrent reader sees the old entry or the new one, never half.
async function writeEntry(root, entry) {
  const file = entryFile(root, entry.key);
  const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(temp, `${JSON.stringify(entry)}\n`);
    await fs.rename(temp, file);
  } catch {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

const tail = (text) => String(text ?? '').slice(-OUTPUT_TAIL);

function storedResult(result) {
  return { command: result.command, code: result.code, signal: null, timedOut: false, ok: true, stdout: tail(result.stdout), stderr: tail(result.stderr) };
}

const push = (memo, slot, item) => memo?.set(slot, [...(memo.get(slot) ?? []), item]);

function stateOf(root, memo) {
  if (memo?.has(TREE_STATE)) return memo.get(TREE_STATE);
  const pending = treeState(root);
  memo?.set(TREE_STATE, pending);
  return pending;
}

async function cachePlan(root, name, command, ctx) {
  if (!cacheable(name, command)) return null;
  const settings = cacheSettings(await readProject(root).catch(() => null));
  if (!settings.enabled) return null;
  const before = (await stateOf(root, ctx.memo))?.stateId;
  const content = ctx.content ?? await judgedOf(root, ctx.memo, before);
  if (!before || !content) return null;
  const scope = ctx.scope ?? 'tree';
  const key = cacheKey({ name, commandLine: command.command, scope, content, toolchain: await toolchainId(root) });
  return { key, name, scope, commandLine: command.command, before, judged: ctx.content ? null : content, verifyRate: settings.verifyRate };
}

async function hit(root, plan, entry, memo) {
  await writeEntry(root, { ...entry, uses: (entry.uses ?? 0) + 1 });
  const cached = { key: plan.key, scope: plan.scope, at: entry.at, digest: entry.digest };
  push(memo, HITS, { command: plan.name, commandLine: plan.commandLine, ...cached });
  progress(`↺ ${plan.name}: resultado em cache de ${entry.at}`);
  return { ...entry.result, cached };
}

// A sampled hit ran again: same outcome refreshes the entry; a different one
// drops it and flags `cache:stale` (the fresh result is the one that counts).
async function reverified(root, plan, entry, result, memo) {
  if (result.ok === entry.result.ok) {
    await writeEntry(root, { ...entry, uses: (entry.uses ?? 0) + 1, verifiedAt: new Date().toISOString() });
    return result;
  }
  await fs.rm(entryFile(root, plan.key), { force: true }).catch(() => {});
  const stale = { command: plan.name, key: plan.key, at: entry.at };
  push(memo, STALE, stale);
  progress(`⚠ ${plan.name}: cache velho (gravado em ${entry.at}); vale a execução nova`);
  return { ...result, cacheStale: stale };
}

// RF-B1-6: stored only when the tree did not move while the command ran. A
// check defers the comparison to its end (one tree state for every command).
async function keep(root, plan, result, memo) {
  const fields = { schemaVersion: 1, key: plan.key, command: plan.name, commandLine: plan.commandLine, scope: plan.scope, uses: 0, at: new Date().toISOString(), result: storedResult(result) };
  const entry = { ...fields, digest: seal(fields) };
  const item = { entry, before: plan.before, judged: plan.judged };
  if (memo?.get(DEFER)) return push(memo, PENDING, item);
  if ((await standing(root, [item])).length) await writeEntry(root, entry);
}

/**
 * Runs `execute` through the cache. `ctx`: `{ memo, scope, content }` — scope
 * and content default to the whole tree state.
 */
export async function withResultCache(root, name, command, ctx, execute) {
  const plan = await cachePlan(root, name, command, ctx);
  if (!plan) return execute();
  const entry = await readEntry(root, plan.key);
  const fresh = Boolean(ctx.memo?.get(FRESH));
  if (entry && !fresh && !shouldVerify(plan.key, entry.uses ?? 0, plan.verifyRate)) return hit(root, plan, entry, ctx.memo);
  const result = await execute();
  if (entry) return reverified(root, plan, entry, result, ctx.memo);
  if (result.ok) await keep(root, plan, result, ctx.memo);
  return result;
}

/** A check's memo: shares its tree state with the cache and defers the stores to the end. */
export function primeCacheMemo(memo, state) {
  memo?.set(TREE_STATE, state);
  memo?.set(DEFER, true);
}

/** End of a check: stores the deferred green results if the tree did not move. */
export async function flushResultCache(root, memo) {
  const pending = memo?.get(PENDING) ?? [];
  if (!pending.length) return;
  memo.set(PENDING, []);
  await Promise.all((await standing(root, pending)).map((item) => writeEntry(root, item.entry)));
}

const staleCheck = (stale) => ({
  name: 'cache:stale', status: 'warning', command: stale.command, key: stale.key,
  message: `resultado em cache de ${stale.command} (${stale.at}) divergiu da reexecução; entrada apagada, vale a execução nova`
});

/** Adds `cached` (reused results) and the `cache:stale` warnings to a check result. */
export function withCacheReport(result, memo) {
  const hits = memo?.get(HITS) ?? [];
  const stale = (memo?.get(STALE) ?? []).map(staleCheck);
  const judged = measuredJudged(memo);
  return { ...result, checks: [...result.checks, ...stale], ...(hits.length ? { cached: hits } : {}), ...(judged ? { judgedContent: judged } : {}) };
}
