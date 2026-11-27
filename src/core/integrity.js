import path from 'node:path';
import { readText, writeText, exists } from './fs.js';
import { readHistory } from './history.js';
import { snapshotOracles, collectOracles, plainTestMatcher } from './oracle-files.js';
import { isManifest } from './test-manifest.js';
import { isHelperEntry } from './oracle-runners.js';
import { writeMirror, mirrorBreach } from './integrity-mirror.js';
import { scopedTests, resolveStartScope } from './oracle-scope.js';

// Version 1 hashed whole files only, version 2 (#69) added manifest slices,
// version 3 added referenced files and runner packages (oracle-files.js). An
// older snapshot never saw the newer kinds, so they come out as added and fail
// the gate until a human confirms them once (the override approves their
// current content); `start` then rewrites the snapshot whole. Rebuilding them
// from git was tried and dropped: commit dates are writable, so a commit made
// after the start can pass for one made before it.
const SNAPSHOT_VERSION = 3;
const storedVersion = (entry) => entry?.version ?? (entry?.manifests ? 2 : 1);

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

// Local file first, mirror after: a failed local write leaves the mirror as it
// was; a failed mirror write is recorded as `mirrored: false`.
async function saveSnapshot(root, state, issue, files, scope = []) {
  const entry = { createdAt: new Date().toISOString(), version: SNAPSHOT_VERSION, files, ...(scope.length ? { scope } : {}) };
  const write = (mirrored) => {
    state.issues[issue] = { ...entry, mirrored };
    return writeText(path.join(root, FILE), `${JSON.stringify(state)}\n`);
  };
  await write(true);
  if (!(await writeMirror(root, issue, entry))) await write(false);
  return { createdAt: entry.createdAt, files: Object.keys(files).length };
}

// Overrides of this issue recorded after the snapshot. One recorded before it
// spoke about an older state and counts for none.
async function releases(root, issue, since) {
  const mine = (entry) => entry.type === 'override' && entry.issue === issue && String(entry.finding ?? '').startsWith(SNAPSHOT);
  return (await readHistory(root)).filter((entry) => mine(entry) && String(entry.at ?? '') >= since);
}

// `oracle:snapshot` releases every difference open when it was recorded,
// `oracle:snapshot:<file>` that file — each only at the content it approved
// (`approved`, from logOverride); a later edit is a new difference. An entry
// without `approved` predates this and releases by name.
function releasedBy(entries, current) {
  return (rel) => entries.some((entry) => {
    if (entry.finding !== SNAPSHOT && entry.finding !== `${SNAPSHOT}:${rel}`) return false;
    if (!entry.approved || typeof entry.approved !== 'object') return true;
    return Object.hasOwn(entry.approved, rel) && entry.approved[rel] === (current[rel] ?? null);
  });
}

const count = (lists) => Object.values(lists).reduce((sum, list) => sum + list.length, 0);
const listed = (open) => [...(open.tampered ?? []), ...open.changed, ...open.removed, ...open.added];

// A test file that did not exist at start cannot weaken an oracle that was
// there: writing the test the issue asks for is the job (TDD). New tests are
// reported apart and never fail the gate. New configs, scripts, contract files
// and anything in the hidden checks directory still do — they change how the
// existing tests run or what they mean.
// A file the test config points to, or one under __mocks__ (jest applies
// those by name), runs inside every existing test: never exempt as a new test.
// A test helper package installed after start (chai, tsx) is: only a new test uses it.
async function splitNewTests(root, diff, refs) {
  const plain = await plainTestMatcher(root);
  const newTest = (rel) => (plain(rel) && !refs.has(rel) && !/(^|\/)__mocks__\//.test(rel)) || isHelperEntry(rel);
  return { diff: { ...diff, added: diff.added.filter((rel) => !newTest(rel)) }, addedTests: diff.added.filter(newTest) };
}

// The snapshot file was deleted or edited: nothing in it can be compared. Only
// the release of that very file frees it — a generic oracle:snapshot given for
// another difference must not also cover a later deletion of the baseline.
async function breachDrift(root, issue, breach) {
  const free = (await releases(root, issue, breach.createdAt)).some((entry) => entry.finding === `${SNAPSHOT}:${STATE}`);
  const open = { tampered: free ? [] : [STATE], changed: [], removed: [], added: [] };
  return { open, addedTests: [], released: free ? 1 : 0, current: await snapshotOracles(root), createdAt: breach.createdAt, breach: breach.reason };
}

/** Oracle differences of the issue since its start, released ones apart. Null without a snapshot. */
export async function oracleDrift(root, issue, options = {}) {
  const stored = (await readIntegrity(root)).issues[issue];
  const breach = await mirrorBreach(root, issue, stored);
  if (breach) return breachDrift(root, issue, breach);
  if (!stored?.files) return null;
  const { files: current, refs } = await collectOracles(root);
  const legacy = storedVersion(stored) < SNAPSHOT_VERSION;
  const { diff, addedTests } = await splitNewTests(root, compareSnapshots(stored.files, current), refs);
  // An unmirrored entry could have had its scope edited: its scope counts for nothing.
  const scope = stored.mirrored === false ? [] : stored.scope ?? [];
  const { tests: scoped, reason } = await issueScoped(root, diff.changed, refs, scope, options);
  const free = releasedBy(await releases(root, issue, stored.createdAt), current);
  const open = Object.fromEntries(Object.entries(diff).map(([key, list]) => [key, list.filter((rel) => !free(rel) && !scoped.includes(rel))]));
  const released = count(diff) - count(open) - scoped.length;
  return { open, addedTests, scopedTests: scoped, scopeNote: reason, released, current, createdAt: stored.createdAt, legacy, scope: stored.scope ?? [] };
}

// Changed existing plain tests the issue may update (oracle-scope.js); a file
// the config points to or a __mocks__ file never counts as a plain test.
async function issueScoped(root, changed, refs, scope, options) {
  const plain = await plainTestMatcher(root);
  const candidates = changed.filter((rel) => plain(rel) && !refs.has(rel) && !/(^|\/)__mocks__\//.test(rel));
  return scopedTests(root, candidates, scope, options);
}

/** Content an oracle:snapshot override approves: what it releases, as it is now. */
export async function snapshotApproval(root, issue, finding) {
  const drift = await oracleDrift(root, issue);
  if (!drift) return {};
  const target = finding.slice(SNAPSHOT.length + 1);
  const files = target ? [target] : listed(drift.open);
  return Object.fromEntries(files.map((rel) => [rel, drift.current[rel] ?? null]));
}

// Said at start, not only once the gate fails: measuring 1.9.3 with k=5, every
// T4 and T6 run appended a test to an existing file, failed and redid it in a new one.
const FROZEN_RULE = 'pode atualizar teste existente ligado à issue (listado em files ou que cobre o código que você mudou), sem afrouxar; o resto dos testes, a config de teste, arquivos que ela aponta, o runner e o contrato (.nano/policies, permissions.yml, commands.yml) ficam congelados; teste novo vai em arquivo novo';

/** At start: first snapshot of the issue (with its `files` tests as scope), or a rewrite once a human released every difference. */
export async function recordSnapshot(root, issue, issueFiles = []) {
  return { ...(await takeSnapshot(root, issue, issueFiles)), rule: FROZEN_RULE };
}

// `scopeDropped`: `files` entries that name no tracked test, said at start.
async function freshSnapshot(root, state, issue, issueFiles) {
  const oracles = await snapshotOracles(root);
  const { scope, dropped } = await resolveStartScope(root, issueFiles, Object.keys(oracles));
  return { status: 'written', ...(await saveSnapshot(root, state, issue, oracles, scope)), ...(dropped.length ? { scopeDropped: dropped } : {}) };
}

async function takeSnapshot(root, issue, issueFiles) {
  const state = await readIntegrity(root);
  const drift = await oracleDrift(root, issue);
  if (!drift) return freshSnapshot(root, state, issue, issueFiles);
  const pending = count(drift.open);
  const files = Object.keys(state.issues[issue]?.files ?? {}).length;
  if (pending || !drift.released) return { status: 'kept', createdAt: drift.createdAt, files, ...(pending ? { pending } : {}) };
  // The scope of the first start stands: a later start cannot widen it.
  return { status: 'rewritten', released: drift.released, ...(await saveSnapshot(root, state, issue, drift.current, drift.scope ?? [])) };
}

// An existing test file that changed usually means a test appended to it. The
// hint has no file list and comes second: fix lines are clipped at 160 chars
// and the repeated-failure steps keep only the first two (next-failure.js).
const APPENDED_TEST = 'arquivo de teste existente mudou: reverta-o e escreva o teste acrescentado num arquivo de teste novo';
const MANIFEST_SLICE = 'package.json, pyproject.toml, setup.cfg e lockfiles: só a config de teste e a versão do runner são oráculo; outras dependências não';
const LEGACY = 'snapshot de engine anterior não cobria manifesto, arquivo apontado pela config nem runner: humano confirma uma vez com oracle:snapshot';

// What the agent does on its own comes first (revert, move the test); a human
// override is the last line, for a change that is intended and outside the
// issue's scope — the agent is never sent to ask first.
function snapshotFix(issue, drift, hints) {
  const files = listed(drift.open);
  const command = `nanoctl override add --issue ${issue} --finding ${SNAPSHOT}`;
  const notes = drift.breach ? [drift.breach] : hints.appended ? [APPENDED_TEST] : drift.legacy ? [LEGACY] : files.some(isManifest) ? [MANIFEST_SLICE] : [];
  return [
    `reverta ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` (+${files.length - 3})` : ''} e repita o check: fora do escopo da issue`,
    ...notes,
    `só se a mudança for intencional fora do escopo, um humano libera: ${command}:<arquivo> "<motivo>"`
  ];
}

/** Gate of `check --issue`: [] without an issue, a passed entry without a snapshot. */
// `options.base`/`memo`: the same task diff oracle:tamper judges (gates.js).
export async function snapshotChecks(root, issue, options = {}) {
  if (!issue) return [];
  const drift = await oracleDrift(root, issue, options);
  if (!drift) return [{ name: SNAPSHOT, status: 'passed', issue, message: 'sem snapshot do start para esta issue: nada a comparar' }];
  const pending = count(drift.open);
  const note = drift.scopeNote ? { scopeNote: drift.scopeNote } : {};
  const gate = { name: SNAPSHOT, status: pending ? 'failed' : 'passed', issue, ...drift.open, addedTests: drift.addedTests, scopedTests: drift.scopedTests ?? [], ...note, released: drift.released };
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
