// Crypto inventory for PQC-readiness (spec 009). Pure, offline, zero-token:
// classify public-key usage by role and status from file contents + detectors.
// No crypto is performed here; detection is by pattern only.

import path from 'node:path';
import { listFiles, readText } from './fs.js';
import { isCodeFile } from './policy.js';

export const PQC_INVENTORY_VERSION = '1.0';

// Dependency manifests scanned by name (lowercased basename). source: dependency.
const MANIFESTS = new Set(['package.json', 'package-lock.json', 'requirements.txt', 'pyproject.toml', 'go.mod', 'go.sum', 'cargo.toml', 'gemfile', 'composer.json', 'pom.xml', 'build.gradle']);

// What a file is for inventory: 'code', 'dependency', or null (skip prose/docs).
export function cryptoFileSource(rel) {
  if (MANIFESTS.has(rel.split('/').pop().toLowerCase())) return 'dependency';
  return isCodeFile(rel) ? 'code' : null;
}

// Built-in detectors. Advanced packs add more via stack-defs `cryptoDetectors`.
// role: key-exchange | signature | key-encapsulation. status: quantum-vulnerable | pqc.
export const DEFAULT_CRYPTO_DETECTORS = [
  { pattern: /\bcreateECDH\b/, primitive: 'ecdh', role: 'key-exchange', status: 'quantum-vulnerable', confidence: 'high' },
  { pattern: /\becdsa\b/i, primitive: 'ecdsa', role: 'signature', status: 'quantum-vulnerable', confidence: 'high' },
  { pattern: /['"]x25519['"]/i, primitive: 'x25519', role: 'key-exchange', status: 'quantum-vulnerable', confidence: 'high' },
  { pattern: /['"]ed25519['"]/i, primitive: 'ed25519', role: 'signature', status: 'quantum-vulnerable', confidence: 'high' },
  { pattern: /['"]rsa['"]/i, primitive: 'rsa', role: 'signature', status: 'quantum-vulnerable', confidence: 'low' },
  { pattern: /\bML-KEM\b|\bmlkem\b/i, primitive: 'ml-kem', role: 'key-encapsulation', status: 'pqc', confidence: 'high' },
  { pattern: /\bML-DSA\b|\bmldsa\b/i, primitive: 'ml-dsa', role: 'signature', status: 'pqc', confidence: 'high' }
];

function countBy(inventory) {
  const byRole = {};
  const byStatus = {};
  for (const entry of inventory) {
    byRole[entry.role] = (byRole[entry.role] ?? 0) + 1;
    byStatus[entry.status] = (byStatus[entry.status] ?? 0) + 1;
  }
  return { byRole, byStatus };
}

// files: [{ path, content, source }]. Returns a stable inventory + counts.
export function scanCrypto(files, detectors = DEFAULT_CRYPTO_DETECTORS) {
  const inventory = [];
  const seen = new Set();
  for (const file of files ?? []) {
    String(file.content ?? '').split(/\r?\n/).forEach((text, index) => {
      for (const detector of detectors) {
        if (!detector.pattern.test(text)) continue;
        const line = index + 1;
        const key = `${file.path}:${line}:${detector.primitive}`;
        if (seen.has(key)) continue;
        seen.add(key);
        inventory.push({ file: file.path, line, primitive: detector.primitive, role: detector.role, status: detector.status, source: file.source ?? 'code', confidence: detector.confidence ?? 'low' });
      }
    });
  }
  return { pqcInventoryVersion: PQC_INVENTORY_VERSION, inventory, counts: countBy(inventory) };
}

function groupByStatus(inventory) {
  const groups = {};
  for (const entry of inventory) (groups[entry.status] ??= []).push(entry);
  return groups;
}

// Human block for `nanoctl inspect pqc` (no --json). pt-BR output (CLAUDE.md §9).
export function renderInventory(result) {
  const { inventory, counts } = result;
  if (!inventory.length) return 'Inventário de cripto: nenhum primitivo de chave pública encontrado.';
  const lines = ['Inventário de cripto (PQC-readiness)'];
  for (const [status, entries] of Object.entries(groupByStatus(inventory))) {
    lines.push(`  ${status} (${entries.length}):`);
    for (const entry of entries) lines.push(`    ${entry.file}:${entry.line} ${entry.primitive} [${entry.role}] (confiança ${entry.confidence})`);
  }
  lines.push(`  por papel: ${Object.entries(counts.byRole).map(([role, n]) => `${role}: ${n}`).join(', ')}`);
  return lines.join('\n');
}

// `nanoctl inspect pqc [--json]`: the inventory, rendered or raw (spec 009).
export async function inspectPqc(root, { json } = {}) {
  const result = await cryptoInventory(root);
  return json ? result : renderInventory(result);
}

// Offline inventory over a project's visible files (git view, minus build dirs).
// No network, no execution of the project's code (CA-NO-DEP).
export async function cryptoInventory(root, options = {}) {
  const detectors = options.detectors ?? DEFAULT_CRYPTO_DETECTORS;
  const absolute = await listFiles(root, options);
  const scannable = [];
  for (const abs of absolute) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const source = cryptoFileSource(rel);
    if (source) scannable.push({ path: rel, content: await readText(abs), source });
  }
  return scanCrypto(scannable, detectors);
}
