import path from 'node:path';
import { readText, exists } from './fs.js';
import { parseYaml } from './yaml.js';
import { listSpecs } from './specs.js';
import { listCommands } from './commands.js';
import { runCommand } from './runner.js';
import { readQuality } from './policy.js';

// QG-05 — spec:contracts. Turns the SDD specs into executable contracts: a spec
// declares pre/post-conditions and invariants in `specs/NNN-slug/contracts.yml`,
// each wired to a catalog command that verifies it (the project owns the check,
// as with the observability contract — neutral, zero-token). The gate validates
// the declarations and runs them, so a spec's guarantees are checked, not just
// written down (correct by construction). Opt-in by presence: silent until a
// spec carries a contracts.yml. `mode: advisory` in quality.yml downgrades it.
//
// The contract id is the map key (the engine's YAML uses maps, not lists of
// maps), e.g.:
//   contracts:
//     CT-1:
//       kind: invariant
//       verify:
//         command_ref: contract-ct1

const KINDS = ['precondition', 'postcondition', 'invariant'];

async function specContractFiles(root) {
  const out = [];
  for (const spec of await listSpecs(root)) {
    const file = path.join(root, 'specs', spec, 'contracts.yml');
    if (await exists(file)) out.push({ spec, file });
  }
  return out;
}

function parseContracts(spec, doc) {
  const raw = doc?.contracts && typeof doc.contracts === 'object' && !Array.isArray(doc.contracts) ? doc.contracts : {};
  return Object.entries(raw).map(([id, item]) => ({
    spec, id, kind: item?.kind ?? null, commandRef: item?.verify?.command_ref ?? null
  }));
}

// Structural finding for an ill-formed contract, or null when it is runnable.
function invalidContract(contract, commands) {
  const where = `${contract.spec}/${contract.id}`;
  if (!KINDS.includes(contract.kind)) return { rule: 'contract-kind-invalid', spec: contract.spec, id: contract.id, fix: `${where}: kind deve ser ${KINDS.join('|')}` };
  if (!contract.commandRef || !commands[contract.commandRef]) return { rule: 'contract-command-missing', spec: contract.spec, id: contract.id, fix: `${where}: verify.command_ref deve existir no catálogo` };
  return null;
}

async function runContracts(root, contracts, commands, options, findings) {
  for (const contract of contracts) {
    if (invalidContract(contract, commands)) continue;
    const result = await runCommand(root, contract.commandRef, { memo: options.memo });
    if (!result.ok) findings.push({ rule: 'contract-failed', spec: contract.spec, id: contract.id, fix: `${contract.spec}/${contract.id}: contrato (${contract.kind}) violado — comando ${contract.commandRef} saiu ${result.code}` });
  }
}

export async function specContractsGate(root, options = {}) {
  const files = await specContractFiles(root);
  if (!files.length) return null; // opt-in por presença
  const mode = (await readQuality(root))?.rules?.spec_contracts?.mode === 'advisory' ? 'advisory' : 'enforce';
  const commands = await listCommands(root);
  const contracts = [];
  for (const { spec, file } of files) contracts.push(...parseContracts(spec, parseYaml(await readText(file))));
  const findings = contracts.map((contract) => invalidContract(contract, commands)).filter(Boolean);
  if (!options.skipProjectCommands) await runContracts(root, contracts, commands, options, findings);
  const base = { name: 'spec:contracts', mode, contracts: contracts.length };
  if (mode === 'advisory') return { ...base, status: 'passed', advisories: findings };
  const gate = { ...base, status: findings.length ? 'failed' : 'passed', violations: findings };
  return findings.length ? { ...gate, fix: findings.slice(0, 3).map((item) => item.fix) } : gate;
}
