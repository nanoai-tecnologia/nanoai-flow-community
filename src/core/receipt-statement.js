import { createHash } from 'node:crypto';
import { gitRun } from './git.js';
import { cacheKey, toolchainId } from './check-cache.js';
import { judgedFor } from './judged-tree.js';
import { readIntegrity } from './integrity.js';
import { expandLine } from './receipt-format.js';
import { cryptoInventory } from './pqc.js';
import { readPolicy, readArchitecture } from './policy.js';
import { parseFitness, fitnessDigest } from './arch-fitness.js';

// in-toto Statement v1 of a receipt (spec 007, C3, RF-C3-1): the receipt names
// the tree it verified (git tree of HEAD plus the stateId of the whole working
// tree) and what verified it (gates, command identities, harness, oracle
// snapshot). The line stores only what cannot be rebuilt (`intoto`: tree,
// command keys, oracle hash); `receiptStatement` rebuilds the Statement from
// the receipt, so the line stays small (spec 006, CA-22). The bytes that the
// chain links and the signature covers are the line itself, which carries
// every field of the Statement.

export const STATEMENT_TYPE = 'https://in-toto.io/Statement/v1';
export const PREDICATE_TYPE = 'https://nanoai.com.br/nano-engine/receipt/v1';
const HEX = /^[0-9a-f]{40,64}$/;
const bare = (digest) => String(digest).replace(/^sha256:/, '');

/** HEAD and its tree in one git process (nulls outside a repository). */
export async function headIdentity(root) {
  const result = await gitRun(root, ['rev-parse', 'HEAD', 'HEAD^{tree}']);
  const [head, tree] = result.ok ? result.stdout.trim().split(/\r?\n/) : [];
  return { head: HEX.test(head ?? '') ? head : null, tree: HEX.test(tree ?? '') ? tree : null };
}

// Leaf command runs of a check: { name, command } of every executed command.
// A top-level run has no name of its own: the gate names it (commands:check → check).
function leaves(value, name, out = []) {
  if (!value || typeof value !== 'object') return out;
  if (typeof value.command === 'string') out.push({ name: value.name ?? name, command: value.command });
  for (const child of Array.isArray(value.results) ? value.results : []) leaves(child, child?.name, out);
  return out;
}

// Command identity = the B1 content key: command, command line, judged content and
// toolchain in one hash (scope tree), the same key a cached result carries.
async function commandKeys(root, check) {
  if (!check?.stateId) return {};
  const runs = (check.checks ?? []).flatMap((item) => leaves(item.result, item.command ?? String(item.name).replace(/^commands:/, '')));
  if (!runs.length) return {};
  const [toolchain, content] = await Promise.all([toolchainId(root), check.judgedContent ?? judgedFor(root, check.stateId)]);
  return Object.fromEntries(runs.map((run) => [run.name, bare(cacheKey({ name: run.name, commandLine: run.command, scope: 'tree', content, toolchain }))]));
}

async function oracleHash(root, issue) {
  if (!issue) return null;
  const files = (await readIntegrity(root).catch(() => null))?.issues?.[issue]?.files;
  return files ? createHash('sha256').update(JSON.stringify(files)).digest('hex') : null;
}

// PQC posture (spec 009, CA-RECEIPT): digest of the crypto inventory, the gate
// mode, and the vulnerable/pqc counts. Static and offline; no crypto performed.
async function pqcSnapshot(root) {
  const [result, policy] = await Promise.all([cryptoInventory(root), readPolicy(root, 'pqc')]);
  const byStatus = result.counts?.byStatus ?? {};
  return {
    digest: createHash('sha256').update(JSON.stringify(result.inventory)).digest('hex'),
    mode: policy.mode === 'enforce' ? 'enforce' : 'advisory',
    counts: { quantumVulnerable: byStatus['quantum-vulnerable'] ?? 0, pqc: byStatus.pqc ?? 0 }
  };
}

// QG-06: maintainability snapshot the quality:maintainability gate already
// computed for the changed files, carried into the receipt so each receipt
// versions the metrics of what it touched. Absent when the gate is off.
function maintainabilitySnapshot(check) {
  const gate = (check?.checks ?? []).find((item) => item.name === 'quality:maintainability');
  return gate?.snapshot ? gate.snapshot : null;
}

// QG-02: the architecture:fitness gate carried into the receipt — the digest of
// the layer rules, the mode, and the forbidden-edge count the check saw (after
// baseline). Absent when the gate is off. Static; no project code is executed.
async function archSnapshot(root, check) {
  const raw = (await readArchitecture(root).catch(() => null))?.rules?.fitness;
  if (!raw || !(raw.enabled ?? true)) return null;
  const policy = parseFitness(raw);
  const gate = (check?.checks ?? []).find((item) => item.name === 'architecture:fitness');
  const violations = (gate?.findings ?? gate?.advisories ?? []).length;
  return { digest: fitnessDigest(policy), mode: policy.mode, violations };
}

/** Compact `intoto` field of a new receipt. `check` is the raw check (real command lines). */
export async function statementFields(root, check, { tree, issue } = {}) {
  const [commands, oracle, pqc, arch] = await Promise.all([commandKeys(root, check), oracleHash(root, issue), pqcSnapshot(root), archSnapshot(root, check)]);
  const maintainability = maintainabilitySnapshot(check);
  const intoto = { ...(tree ? { tree } : {}), ...(Object.keys(commands).length ? { commands } : {}), ...(oracle ? { oracle } : {}), pqc, ...(maintainability ? { maintainability } : {}), ...(arch ? { arch } : {}) };
  return Object.keys(intoto).length ? { intoto } : {};
}

function subjectOf(receipt) {
  const digest = { ...(receipt.intoto?.tree ? { gitTree: receipt.intoto.tree } : {}), ...(receipt.stateId ? { nanoStateId: bare(receipt.stateId) } : {}) };
  return [{ name: receipt.project?.name ?? 'project', digest }];
}

function predicateOf(receipt) {
  const { intoto = {} } = receipt;
  return {
    receiptId: receipt.receiptId, ...(receipt.issue ? { issue: receipt.issue } : {}), status: receipt.status, projectCommandsRun: receipt.projectCommandsRun === true,
    headSha: receipt.headSha ?? null, stateId: receipt.stateId ?? null,
    gates: (receipt.checks ?? []).map((item) => ({ name: item.name, status: item.status })),
    commands: Object.entries(intoto.commands ?? {}).map(([name, key]) => ({ name, key: `sha256:${key}` })),
    ...(receipt.cached?.length ? { cached: receipt.cached } : {}), harness: receipt.harness ?? null,
    oracleSnapshot: intoto.oracle ? `sha256:${intoto.oracle}` : null, ...(intoto.pqc ? { pqc: intoto.pqc } : {}), ...(intoto.maintainability ? { maintainability: intoto.maintainability } : {}), ...(intoto.arch ? { arch: intoto.arch } : {}), prev: receipt.prev ?? null, createdAt: receipt.createdAt
  };
}

/** The in-toto Statement v1 a stored receipt stands for. */
export function receiptStatement(stored) {
  const receipt = expandLine(stored);
  return { _type: STATEMENT_TYPE, subject: subjectOf(receipt), predicateType: PREDICATE_TYPE, predicate: predicateOf(receipt) };
}
