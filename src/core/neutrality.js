import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readConfig } from './config.js';
import { exists, listFiles, readText } from './fs.js';
import { resolveProjectPathSafe } from './path-sandbox.js';

const finding = (code, message, evidence = {}) => ({ code, message, ...evidence });
const text = (value) => typeof value === 'string' ? value.trim() : '';

async function filesAt(root, entry) {
  const target = await resolveProjectPathSafe(root, text(entry));
  if (!(await exists(target))) return [];
  return (await fs.stat(target)).isDirectory() ? listFiles(target) : [target];
}

function terms(contract) {
  return Array.isArray(contract?.forbidden_terms) ? contract.forbidden_terms.map(text).filter(Boolean) : [];
}

function paths(contract) {
  return Array.isArray(contract?.scan_paths) ? contract.scan_paths.map(text).filter(Boolean) : [];
}

async function candidates(root, entries, findings) {
  const files = [];
  for (const entry of entries) await appendCandidate(root, entry, files, findings);
  return [...new Set(files)];
}

async function appendCandidate(root, entry, files, findings) {
  try {
    const matches = await filesAt(root, entry);
    if (!matches.length) findings.push(finding('path-missing', 'Path de neutralidade não existe.', { file: entry }));
    files.push(...matches);
  } catch (error) {
    findings.push(finding('path-invalid', error.message, { file: entry }));
  }
}

async function scanFile(root, file, prohibited, findings) {
  let content;
  try { content = (await readText(file)).toLowerCase(); } catch { return; }
  for (const term of prohibited) if (content.includes(term.toLowerCase())) findings.push(finding('forbidden-binding', 'Vínculo proibido encontrado.', { file: path.relative(root, file), term }));
}

export async function neutralityGate(root) {
  const contract = await readConfig(root, 'neutrality');
  if (!contract) return { name: 'architecture:neutrality', status: 'failed', findings: [finding('contract-missing', 'Crie .nano/neutrality.yml.')] };
  const findings = [];
  if (Number(contract.schema_version) !== 1) findings.push(finding('schema-invalid', 'schema_version suportado: 1.0.'));
  if (contract.enforce !== true) findings.push(finding('enforcement-required', 'Neutralidade deve estar com enforce: true.'));
  const entries = paths(contract);
  if (!entries.length) findings.push(finding('scan-paths-required', 'Declare scan_paths.'));
  const prohibited = terms(contract);
  for (const file of await candidates(root, entries, findings)) await scanFile(root, file, prohibited, findings);
  return { name: 'architecture:neutrality', status: findings.length ? 'failed' : 'passed', findings };
}
