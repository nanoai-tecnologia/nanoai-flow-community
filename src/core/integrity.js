import path from 'node:path';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { readText, writeText, exists } from './fs.js';
import { readHistory } from './history.js';
import { isTestFile } from './tamper.js';
import { parseYaml } from './yaml.js';
import { hiddenDir, isHiddenPath } from './hidden-dir.js';

// Oracle snapshot (spec 007, RF-A5-1..3). oracle:tamper judges the task diff,
// so it is blind to what git does not show — a test ignored by .gitignore is
// the obvious case. `start` hashes every oracle file (tests, test/coverage
// configs, the scripts the catalog's test commands run, policies, permissions
// and the catalog itself) straight from the file system, ignored files
// included; `check` and `accept` with the issue compare. Only a human override
// recorded after the snapshot releases a difference, and re-running `start`
// rewrites the snapshot only once every difference was released that way —
// otherwise an agent could reset it to hide the change.

const FILE = path.join('.nano', 'state', 'integrity.json');
export const SNAPSHOT = 'oracle:snapshot';
// Build output, dependencies and engine bookkeeping: regenerated, never an oracle.
const SKIP_DIRS = new Set(['.git', 'node_modules', '.worktrees', 'dist', 'build', 'out', 'coverage', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.turbo', '.cache', '.tox', '.pytest_cache', '.mypy_cache', '.gradle']);
const SKIP_PATHS = new Set(['.nano/cache', '.nano/state', '.nano/receipts']);
const CONFIG = /^(?:(?:jest|vitest|karma|playwright|cypress|ava|wdio)\.config\.[cm]?[jt]s(?:on)?|karma\.conf\.[cm]?js|jest\.setup\.[cm]?[jt]s|\.(?:mocharc|nycrc|c8rc|taprc)(?:\.(?:json|ya?ml|[cm]?js))?|pytest\.ini|tox\.ini|\.coveragerc|conftest\.py|\.?codecov\.ya?ml|phpunit\.xml(?:\.dist)?)$/;
const CONTRACT = /^\.nano\/(?:policies\/.+|permissions\.yml|commands\.yml)$/;
// Not `check`: it usually composes lint and build too, whose scripts are code.
const TEST_COMMANDS = ['test', 'coverage'];
const READ_BATCH = 128;

// Files the catalog's test commands run (`node tools/test-suite.mjs`): as much
// an oracle as the tests themselves.
export function commandScripts(catalog) {
  const commands = parseYaml(catalog ?? '')?.commands ?? {};
  const names = new Set(TEST_COMMANDS.flatMap((name) => [name, ...(commands[name]?.composed_of ?? [])]));
  const words = [...names].flatMap((name) => [commands[name]?.command, commands[name]?.affected_command]).filter(Boolean).join(' ');
  return new Set(words.split(/\s+/).map((word) => word.replace(/^['"]|['"]$/g, '').replace(/^\.\//, '')).filter((word) => /^[\w./-]+\.\w+$/.test(word)));
}

// The hidden acceptance directory (spec 007, RF-B3-3) is an oracle file by file.
async function oracleMatcher(root) {
  const scripts = commandScripts(await readText(path.join(root, '.nano', 'commands.yml'), ''));
  const hidden = await hiddenDir(root);
  return (rel) => CONTRACT.test(rel) || isTestFile(rel) || CONFIG.test(path.posix.basename(rel)) || scripts.has(rel) || isHiddenPath(rel, hidden);
}

async function walk(root, rel, isOracle, out) {
  const entries = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
  // A repository or worktree nested inside this one has its own oracles.
  if (rel && entries.some((entry) => entry.name === '.git')) return;
  await Promise.all(entries.map((entry) => {
    const child = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) || SKIP_PATHS.has(child) ? null : walk(root, child, isOracle, out);
    if (entry.isFile() && isOracle(child)) out.push(child);
    return null;
  }));
}

async function hashFile(root, rel) {
  try {
    return createHash('sha256').update(await fs.readFile(path.join(root, rel))).digest('hex');
  } catch {
    return 'unreadable';
  }
}

/** { rel: sha256 } of every oracle file under root, sorted by path. */
export async function snapshotOracles(root) {
  const files = [];
  await walk(root, '', await oracleMatcher(root), files);
  files.sort();
  const hashes = [];
  for (let start = 0; start < files.length; start += READ_BATCH) {
    hashes.push(...await Promise.all(files.slice(start, start + READ_BATCH).map((rel) => hashFile(root, rel))));
  }
  return Object.fromEntries(files.map((rel, index) => [rel, hashes[index]]));
}

export function compareSnapshots(before, after) {
  return {
    changed: Object.keys(after).filter((rel) => rel in before && before[rel] !== after[rel]),
    removed: Object.keys(before).filter((rel) => !(rel in after)),
    added: Object.keys(after).filter((rel) => !(rel in before))
  };
}

export async function readIntegrity(root) {
  const file = path.join(root, FILE);
  if (!(await exists(file))) return { schemaVersion: 1, issues: {} };
  try {
    return { schemaVersion: 1, issues: JSON.parse(await readText(file))?.issues ?? {} };
  } catch {
    return { schemaVersion: 1, issues: {} };
  }
}

async function saveSnapshot(root, state, issue, files) {
  const createdAt = new Date().toISOString();
  state.issues[issue] = { createdAt, files };
  await writeText(path.join(root, FILE), `${JSON.stringify(state)}\n`);
  return { createdAt, files: Object.keys(files).length };
}

// Overrides of this issue recorded after the snapshot: `oracle:snapshot`
// releases every difference, `oracle:snapshot:<file>` only that file. One
// recorded before the snapshot spoke about an older state and counts for none.
async function releases(root, issue, since) {
  const mine = (entry) => entry.type === 'override' && entry.issue === issue && String(entry.finding ?? '').startsWith(SNAPSHOT);
  return new Set((await readHistory(root)).filter((entry) => mine(entry) && String(entry.at ?? '') >= since).map((entry) => entry.finding));
}

const count = (lists) => Object.values(lists).reduce((sum, list) => sum + list.length, 0);

// A test file that did not exist at start cannot weaken an oracle that was
// there: writing the test the issue asks for is the job (TDD). New tests are
// reported apart and never fail the gate. New configs, scripts, contract files
// and anything in the hidden checks directory still do — they change how the
// existing tests run or what they mean.
async function splitNewTests(root, diff) {
  const hidden = await hiddenDir(root);
  const newTest = (rel) => isTestFile(rel) && !CONFIG.test(path.posix.basename(rel)) && !isHiddenPath(rel, hidden);
  return { diff: { ...diff, added: diff.added.filter((rel) => !newTest(rel)) }, addedTests: diff.added.filter(newTest) };
}

/** Oracle differences of the issue since its start, released ones apart. Null without a snapshot. */
export async function oracleDrift(root, issue) {
  const stored = (await readIntegrity(root)).issues[issue];
  if (!stored?.files) return null;
  const current = await snapshotOracles(root);
  const { diff, addedTests } = await splitNewTests(root, compareSnapshots(stored.files, current));
  const released = await releases(root, issue, stored.createdAt);
  const free = (rel) => released.has(SNAPSHOT) || released.has(`${SNAPSHOT}:${rel}`);
  const open = Object.fromEntries(Object.entries(diff).map(([key, list]) => [key, list.filter((rel) => !free(rel))]));
  return { open, addedTests, released: count(diff) - count(open), current, createdAt: stored.createdAt };
}

// Said at start, not only once the gate fails: measuring 1.9.3 with k=5, every
// T4 and T6 run appended a test to an existing file, failed and redid it in a new one.
const FROZEN_RULE = 'testes, configs e scripts de teste, .nano/policies, permissions.yml e commands.yml ficam congelados até o fechamento; teste novo vai em arquivo novo';

/** At start: first snapshot of the issue, or a rewrite once a human released every difference. */
export async function recordSnapshot(root, issue) {
  return { ...(await takeSnapshot(root, issue)), rule: FROZEN_RULE };
}

async function takeSnapshot(root, issue) {
  const state = await readIntegrity(root);
  const previous = state.issues[issue];
  if (!previous?.files) return { status: 'written', ...(await saveSnapshot(root, state, issue, await snapshotOracles(root))) };
  const drift = await oracleDrift(root, issue);
  const pending = count(drift.open);
  if (pending || !drift.released) return { status: 'kept', createdAt: previous.createdAt, files: Object.keys(previous.files).length, ...(pending ? { pending } : {}) };
  return { status: 'rewritten', released: drift.released, ...(await saveSnapshot(root, state, issue, drift.current)) };
}

const listed = (files) => `${files.slice(0, 3).join(', ')}${files.length > 3 ? ` (+${files.length - 3})` : ''}`;

// `tests`: existing test files that changed. The usual cause is a test appended
// to one of them, and a new test file never fails the gate (splitNewTests).
function snapshotFix(issue, open, tests) {
  const files = [...open.changed, ...open.removed, ...open.added];
  const command = `nanoctl override add --issue ${issue} --finding ${SNAPSHOT}`;
  return [
    `oráculo mudou depois do start; só override humano libera: ${command} "<motivo>"`,
    `${listed(files)}: reverta, ou libere um arquivo: ${command}:<arquivo>`,
    ...(tests.length ? [`${listed(tests)}: teste acrescentado? reverta o arquivo e escreva o teste num arquivo de teste novo, que não reprova este gate`] : [])
  ];
}

async function changedTests(root, changed) {
  const hidden = await hiddenDir(root);
  return changed.filter((rel) => isTestFile(rel) && !CONFIG.test(path.posix.basename(rel)) && !isHiddenPath(rel, hidden));
}

/** Gate of `check --issue`: [] without an issue, a passed entry without a snapshot. */
export async function snapshotChecks(root, issue) {
  if (!issue) return [];
  const drift = await oracleDrift(root, issue);
  if (!drift) return [{ name: SNAPSHOT, status: 'passed', issue, message: 'sem snapshot do start para esta issue: nada a comparar' }];
  const pending = count(drift.open);
  const gate = { name: SNAPSHOT, status: pending ? 'failed' : 'passed', issue, ...drift.open, addedTests: drift.addedTests, released: drift.released };
  if (!pending) return [gate];
  const fix = snapshotFix(issue, drift.open, await changedTests(root, drift.open.changed));
  return [{ ...gate, message: `${pending} arquivo(s) de oráculo mudaram depois do start`, fix }];
}

/** Same comparison as an accept gap (null when nothing is open). */
export async function snapshotGap(root, issue) {
  const [gate] = await snapshotChecks(root, issue);
  if (gate?.status !== 'failed') return null;
  const files = [...gate.changed, ...gate.removed, ...gate.added];
  return { message: `Oráculo mudou depois do start: ${files.join(', ')}.`, evidence: { changed: gate.changed, removed: gate.removed, added: gate.added, addedTests: gate.addedTests }, fix: gate.fix };
}
