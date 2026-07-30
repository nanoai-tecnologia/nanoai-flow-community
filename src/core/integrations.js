import { readConfig, readCommands } from './config.js';
import { runCommand } from './runner.js';

// Neutral opt-in integrations mechanism (ADR 0003). The project declares
// adapters in .nano/integrations.yml as a name->config map; the kernel only
// runs an already-cataloged command_ref — never arbitrary shell, never a
// built-in vendor.

const EVENTS = ['on_task_completion', 'on_check', 'on_release', 'manual'];
const finding = (code, message, evidence = {}) => ({ code, message, evidence });
const text = (value) => (typeof value === 'string' ? value.trim() : '');

function isMap(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function entries(contract) {
  if (!isMap(contract?.integrations)) return [];
  return Object.entries(contract.integrations).map(([name, value]) => ({ name, ...(value ?? {}) }));
}

function enabledEntries(contract) {
  return entries(contract).filter((entry) => entry.enabled !== false);
}

function validateEntry(entry, commands, findings) {
  if (!EVENTS.includes(text(entry.event))) findings.push(finding('event-invalid', `event inválido em ${entry.name}.`, { event: entry.event }));
  const ref = text(entry.command_ref);
  if (!ref || !commands[ref]) findings.push(finding('command-required', `command_ref de ${entry.name} deve existir no catálogo.`, { command_ref: ref }));
}

async function validate(root, contract) {
  const findings = [];
  if (Number(contract?.schema_version) !== 1) findings.push(finding('schema-invalid', 'schema_version suportado: 1.0.'));
  if (contract?.integrations !== undefined && !isMap(contract.integrations)) findings.push(finding('integrations-invalid', 'integrations deve ser um mapa nome: {…}.'));
  const commands = (await readCommands(root))?.commands ?? {};
  for (const entry of enabledEntries(contract)) validateEntry(entry, commands, findings);
  return findings;
}

function selected(contract, event) {
  return enabledEntries(contract).filter((entry) => !event || text(entry.event) === event);
}

async function runEntry(root, entry) {
  const command = text(entry.command_ref);
  const result = await runCommand(root, command);
  return { name: entry.name, command, ok: result.ok, code: result.code, timedOut: result.timedOut };
}

async function executeEvidence(root, contract, options, findings) {
  if (!options.run || findings.length) return null;
  const results = [];
  for (const entry of selected(contract, text(options.event))) results.push(await runEntry(root, entry));
  return results;
}

function summarize(contract) {
  return enabledEntries(contract).map((entry) => ({ name: entry.name, event: text(entry.event), command_ref: text(entry.command_ref) }));
}

function report(contract, findings, evidence) {
  const applicable = enabledEntries(contract).length > 0;
  const failed = findings.length > 0 || (evidence ?? []).some((result) => result.ok === false);
  const status = failed ? 'failed' : applicable ? 'passed' : 'not-applicable';
  return { schemaVersion: '1.0', capability: 'integrations', configured: Boolean(contract), applicable, status, integrations: contract ? summarize(contract) : [], findings, evidence };
}

export async function integrations(root, options = {}) {
  const contract = await readConfig(root, 'integrations');
  if (!contract) return report(null, [], null);
  const findings = await validate(root, contract);
  const evidence = await executeEvidence(root, contract, options, findings);
  return report(contract, findings, evidence);
}
