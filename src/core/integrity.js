import path from 'node:path';
import { readText, writeText, exists } from './fs.js';
import { readHistory } from './history.js';
import { snapshotOracles, plainTestMatcher } from './oracle-files.js';
import { isManifest } from './test-manifest.js';
import { writeMirror, mirrorBreach } from './integrity-mirror.js';
import { SNAPSHOT_VERSION, storedVersion, legacyBaseline } from './integrity-legacy.js';

export { snapshotOracles, commandScripts } from './oracle-files.js';

// Oracle snapshot (spec 007, RF-A5-1..3). oracle:tamper judges the task diff,
// so it is blind to what git does not show — a test ignored by .gitignore is
// the obvious case. `start` hashes every oracle (oracle-files.js: tests, test
// configs inside or outside manifests, the files they point to, the catalog's
// test scripts, the installed runner, the contract and the hidden checks)
// straight from the file system, ignored files included; `check` and `accept`
// with the issue compare. Only a human override recorded after the snapshot
// releases a difference, and re-running `start` rewrites the snapshot only once
// every difference was released that way — otherwise an agent could reset it
// to hide the change. A mirror outside the project (integrity-mirror.js) keeps
// the snapshot file itself honest.

const STATE = '.nano/state/integrity.json';
const FILE = path.join(...STATE.split('/'));
export const SNAPSHOT = 'oracle:snapshot';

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
  const entry = { createdAt: new Date().toISOString(), version: SNAPSHOT_VERSION, files };
  state.issues[issue] = { ...entry, mirrored: await writeMirror(root, issue, entry) };
  await writeText(path.join(root, FILE), `${JSON.stringify(state)}\n`);
  return { createdAt: entry.createdAt, files: Object.keys(files).length };
}

// Overrides of this issue recorded after the snapshot: `oracle:snapshot`
// releases every difference, `oracle:snapshot:<file>` only that file. One
// recorded before the snapshot spoke about an older state and counts for none.
async function releases(root, issue, since) {
  const mine = (entry) => entry.type === 'override' && entry.issue === issue && String(entry.finding ?? '').startsWith(SNAPSHOT);
  return new Set((await readHistory(root)).filter((entry) => mine(entry) && String(entry.at ?? '') >= since).map((entry) => entry.finding));
}

const count = (lists) => Object.values(lists).reduce((sum, list) => sum + list.length, 0);
const listed = (open) => [...(open.tampered ?? []), ...open.changed, ...open.removed, ...open.added];

// A test file that did not exist at start cannot weaken an oracle that was
// there: writing the test the issue asks for is the job (TDD). New tests are
// reported apart and never fail the gate. New configs, scripts, contract files
// and anything in the hidden checks directory still do — they change how the
// existing tests run or what they mean.
async function splitNewTests(root, diff) {
  const newTest = await plainTestMatcher(root);
  return { diff: { ...diff, added: diff.added.filter((rel) => !newTest(rel)) }, addedTests: diff.added.filter(newTest) };
}

// The snapshot file was deleted or edited: nothing in it can be compared.
async function breachDrift(root, issue, breach) {
  const released = await releases(root, issue, breach.createdAt);
  const free = released.has(SNAPSHOT) || released.has(`${SNAPSHOT}:${STATE}`);
  const open = { tampered: free ? [] : [STATE], changed: [], removed: [], added: [] };
  return { open, addedTests: [], released: free ? 1 : 0, current: await snapshotOracles(root), createdAt: breach.createdAt, breach: breach.reason };
}

/** Oracle differences of the issue since its start, released ones apart. Null without a snapshot. */
export async function oracleDrift(root, issue) {
  const stored = (await readIntegrity(root)).issues[issue];
  const breach = await mirrorBreach(root, issue, stored);
  if (breach) return breachDrift(root, issue, breach);
  if (!stored?.files) return null;
  const current = await snapshotOracles(root);
  const legacy = storedVersion(stored) < SNAPSHOT_VERSION;
  const base = legacy ? { ...(await legacyBaseline(root, stored, current)), ...stored.files } : stored.files;
  const { diff, addedTests } = await splitNewTests(root, compareSnapshots(base, current));
  const released = await releases(root, issue, stored.createdAt);
  const free = (rel) => released.has(SNAPSHOT) || released.has(`${SNAPSHOT}:${rel}`);
  const open = Object.fromEntries(Object.entries(diff).map(([key, list]) => [key, list.filter((rel) => !free(rel))]));
  return { open, addedTests, released: count(diff) - count(open), current, createdAt: stored.createdAt, legacy };
}

// Said at start, not only once the gate fails: measuring 1.9.3 with k=5, every
// T4 and T6 run appended a test to an existing file, failed and redid it in a new one.
const FROZEN_RULE = 'testes, config de teste (também no package.json/pyproject), arquivos que ela aponta, o runner instalado, .nano/policies, permissions.yml e commands.yml ficam congelados até o fechamento; teste novo vai em arquivo novo';

/** At start: first snapshot of the issue, or a rewrite once a human released every difference. */
export async function recordSnapshot(root, issue) {
  return { ...(await takeSnapshot(root, issue)), rule: FROZEN_RULE };
}

async function takeSnapshot(root, issue) {
  const state = await readIntegrity(root);
  const drift = await oracleDrift(root, issue);
  if (!drift) return { status: 'written', ...(await saveSnapshot(root, state, issue, await snapshotOracles(root))) };
  const pending = count(drift.open);
  const files = Object.keys(state.issues[issue]?.files ?? {}).length;
  if (pending || !drift.released) return { status: 'kept', createdAt: drift.createdAt, files, ...(pending ? { pending } : {}) };
  return { status: 'rewritten', released: drift.released, ...(await saveSnapshot(root, state, issue, drift.current)) };
}

// An existing test file that changed usually means a test appended to it. The
// hint has no file list and comes second: fix lines are clipped at 160 chars
// and the repeated-failure steps keep only the first two (next-failure.js).
const APPENDED_TEST = 'arquivo de teste existente mudou: reverta-o e escreva o teste acrescentado num arquivo de teste novo';
const MANIFEST_SLICE = 'package.json, pyproject.toml, setup.cfg e lockfiles: só a config de teste e a versão do runner são oráculo; outras dependências não';
const LEGACY = 'snapshot de engine anterior não cobria manifesto, arquivo apontado pela config nem runner: o que o git não confirma pede override humano';

// Notes that explain go after the file list; the list says what to revert.
function snapshotFix(issue, drift, hints) {
  const files = listed(drift.open);
  const command = `nanoctl override add --issue ${issue} --finding ${SNAPSHOT}`;
  return [
    `oráculo mudou depois do start; só override humano libera: ${command} "<motivo>"`,
    ...(drift.breach ? [drift.breach] : hints.appended ? [APPENDED_TEST] : []),
    `${files.slice(0, 3).join(', ')}${files.length > 3 ? ` (+${files.length - 3})` : ''}: reverta, ou libere um arquivo: ${command}:<arquivo>`,
    ...(drift.legacy && drift.open.added.length ? [LEGACY] : files.some(isManifest) ? [MANIFEST_SLICE] : [])
  ];
}

/** Gate of `check --issue`: [] without an issue, a passed entry without a snapshot. */
export async function snapshotChecks(root, issue) {
  if (!issue) return [];
  const drift = await oracleDrift(root, issue);
  if (!drift) return [{ name: SNAPSHOT, status: 'passed', issue, message: 'sem snapshot do start para esta issue: nada a comparar' }];
  const pending = count(drift.open);
  const gate = { name: SNAPSHOT, status: pending ? 'failed' : 'passed', issue, ...drift.open, addedTests: drift.addedTests, released: drift.released };
  if (!pending) return [gate];
  const fix = snapshotFix(issue, drift, { appended: drift.open.changed.some(await plainTestMatcher(root)) });
  return [{ ...gate, message: drift.breach ?? `${pending} arquivo(s) de oráculo mudaram depois do start`, fix }];
}

/** Same comparison as an accept gap (null when nothing is open). */
export async function snapshotGap(root, issue) {
  const [gate] = await snapshotChecks(root, issue);
  if (gate?.status !== 'failed') return null;
  const files = listed(gate);
  return { message: `Oráculo mudou depois do start: ${files.join(', ')}.`, evidence: { tampered: gate.tampered ?? [], changed: gate.changed, removed: gate.removed, added: gate.added, addedTests: gate.addedTests }, fix: gate.fix };
}
