import { cryptoInventory } from './pqc.js';

// PQC advisories for the doctor (spec 009, CA-DOCTOR). They stay OUT of the
// score: classic public-key crypto is a migration cost to plan, not a
// nonconformity. The inventory is static and offline; no crypto is performed.

const names = (entries) => [...new Set(entries.map((entry) => entry.primitive))].join(', ');

export async function pqcAdvisories(root) {
  const { inventory } = await cryptoInventory(root);
  const vulnerable = inventory.filter((entry) => entry.status === 'quantum-vulnerable');
  if (!vulnerable.length) return [];
  const out = [];
  const kex = vulnerable.filter((entry) => entry.role === 'key-exchange');
  if (kex.length) out.push({ id: 'pqc-vulnerable-kex', message: `${kex.length} troca(s) de chave vulneravel(is) a quantico: ${names(kex)}`, fix: 'planeje migracao para ML-KEM (NIST FIPS 203) ou hibrido; veja `nanoctl inspect pqc`' });
  const code = vulnerable.filter((entry) => entry.source === 'code');
  if (code.length) out.push({ id: 'pqc-hardcoded', message: `${code.length} uso(s) de cripto classica hard-coded em codigo: ${names(code)}`, fix: 'extraia para wrapper configuravel de cripto-agilidade (ADR 0012) e habilite require_agility em .nano/policies/pqc.yml' });
  return out;
}
