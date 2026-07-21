import { exists } from './fs.js';
import { readConfig, readCommands } from './config.js';
import { runCommand } from './runner.js';
import { resolveProjectPathSafe } from './path-sandbox.js';

const finding = (code, message, evidence = {}) => ({ code, message, evidence });

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function validateDecision(contract, findings) {
  if (Number(contract?.schema_version) !== 1) findings.push(finding('schema-invalid', 'schema_version suportado: 1.0.'));
  if (typeof contract?.required !== 'boolean') findings.push(finding('required-invalid', 'required deve ser true ou false.'));
  if (contract?.required === false && text(contract.reason).length < 10) findings.push(finding('reason-required', 'Observabilidade não aplicável exige justificativa explícita.'));
}

function validateRequiredFields(contract, commands, findings) {
  if (!text(contract.owner)) findings.push(finding('owner-required', 'Observabilidade aplicável exige owner.'));
  if (!Array.isArray(contract.signals) || !contract.signals.length) findings.push(finding('signals-required', 'Declare ao menos um sinal observável.'));
  const command = text(contract.verification?.command_ref);
  if (!command || !commands[command]) findings.push(finding('command-required', 'verification.command_ref deve existir no catálogo.', { command }));
}

async function validateRunbooks(root, contract, findings) {
  if (!Array.isArray(contract.runbooks) || !contract.runbooks.length) {
    findings.push(finding('runbook-required', 'Observabilidade aplicável exige ao menos um runbook.'));
    return;
  }
  for (const entry of contract.runbooks) await validateRunbook(root, entry, findings);
}

async function validateRunbook(root, entry, findings) {
  try {
    const target = await resolveProjectPathSafe(root, text(entry));
    if (!(await exists(target))) findings.push(finding('runbook-missing', 'Runbook declarado não existe.', { path: entry }));
  } catch (error) {
    findings.push(finding('runbook-invalid', error.message, { path: entry }));
  }
}

async function validate(root, contract) {
  const findings = [];
  validateDecision(contract, findings);
  if (contract?.required === true) {
    validateRequiredFields(contract, (await readCommands(root))?.commands ?? {}, findings);
    await validateRunbooks(root, contract, findings);
  }
  return findings;
}

async function executeEvidence(root, contract, options, findings) {
  if (!options.run || findings.length || contract.required !== true) return null;
  const command = text(contract.verification?.command_ref);
  const result = await runCommand(root, command);
  return { command, ok: result.ok, code: result.code, timedOut: result.timedOut };
}

function report(contract, findings, evidence) {
  const applicable = contract?.required === true;
  const failed = findings.length || evidence?.ok === false;
  const status = failed ? 'failed' : applicable ? 'passed' : 'not-applicable';
  return { schemaVersion: '1.0', capability: 'observability', configured: Boolean(contract), applicable, status, contract: contract ?? null, findings, evidence };
}

export async function observability(root, options = {}) {
  const contract = await readConfig(root, 'observability');
  if (!contract) return report(null, [finding('contract-missing', 'Crie .nano/observability.yml.')], null);
  const findings = await validate(root, contract);
  const evidence = await executeEvidence(root, contract, options, findings);
  return report(contract, findings, evidence);
}
