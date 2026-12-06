import path from 'node:path';
import { createHash } from 'node:crypto';
import { readText, writeText, exists } from './fs.js';
import { ruleEnabled } from './policy.js';

// SBOM (AIVSS #8 / OWASP A03, supply chain). A CycloneDX 1.5 inventory of every
// package the npm lockfile resolved, emitted to `.nano/sbom.json` by `nanoctl
// sbom` (and kept fresh by `nanoctl emit`). The gate `supply-chain:sbom` fails
// when a committed SBOM no longer matches the current dependency set, so a
// dependency cannot be added or bumped without regenerating the inventory. The
// file is deterministic (no timestamp, digest-derived serial), so an unchanged
// dependency set re-emits byte-for-byte: the artifact is reviewable in a diff.

const SBOM = (root) => path.join(root, '.nano', 'sbom.json');
const SPEC_VERSION = '1.5';

async function readJson(root, rel) {
  if (!(await exists(path.join(root, rel)))) return null;
  try { return JSON.parse(await readText(path.join(root, rel))); } catch { return null; }
}

// Every resolved package as { name, version } from the lockfile: v2/v3 `packages`
// (node_modules/<name>, scope kept whole) and v1 `dependencies`. The root entry
// ("" / the project itself) and entries without a version are left out.
function lockedPackages(lock) {
  const out = new Map();
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const at = key.lastIndexOf('node_modules/');
    if (at < 0 || !entry?.version) continue;
    out.set(key.slice(at + 'node_modules/'.length), entry.version);
  }
  for (const [name, entry] of Object.entries(lock.dependencies ?? {})) {
    const version = typeof entry === 'string' ? entry : entry?.version;
    if (version && !out.has(name)) out.set(name, version);
  }
  return [...out.entries()].map(([name, version]) => ({ name, version })).sort((a, b) => (a.name < b.name ? -1 : 1));
}

// Fingerprint of the dependency set the gate compares: order-stable, version-aware.
function digestOf(packages) {
  return createHash('sha256').update(JSON.stringify(packages.map((p) => `${p.name}@${p.version}`))).digest('hex');
}

function purl(name, version) {
  const encoded = name.startsWith('@') ? `%40${name.slice(1)}` : name;
  return `pkg:npm/${encoded}@${version}`;
}

/** { digest, count, packages } of the current lockfile, or null when there is none. */
export async function dependencyState(root) {
  const lock = await readJson(root, 'package-lock.json');
  if (!lock) return null;
  const packages = lockedPackages(lock);
  return { digest: digestOf(packages), count: packages.length, packages };
}

/** The CycloneDX 1.5 document for the current tree, or null when there is no lockfile. */
export async function buildSbom(root) {
  const state = await dependencyState(root);
  if (!state) return null;
  const pkg = (await readJson(root, 'package.json')) ?? {};
  return {
    bomFormat: 'CycloneDX',
    specVersion: SPEC_VERSION,
    serialNumber: `urn:uuid:${state.digest.slice(0, 8)}-${state.digest.slice(8, 12)}-${state.digest.slice(12, 16)}-${state.digest.slice(16, 20)}-${state.digest.slice(20, 32)}`,
    version: 1,
    metadata: {
      component: { type: 'application', name: pkg.name ?? path.basename(root), version: pkg.version ?? '0.0.0' },
      properties: [{ name: 'nano:lockfileDigest', value: state.digest }]
    },
    components: state.packages.map((p) => ({ type: 'library', name: p.name, version: p.version, purl: purl(p.name, p.version) }))
  };
}

/** Writes `.nano/sbom.json`. Returns null (skipped) when there is no lockfile. */
export async function writeSbom(root) {
  const bom = await buildSbom(root);
  if (!bom) return null;
  await writeText(SBOM(root), `${JSON.stringify(bom, null, 2)}\n`);
  return { file: '.nano/sbom.json', components: bom.components.length };
}

/** `supply-chain:sbom`: fails on a committed SBOM that no longer matches the lockfile. */
export async function sbomGate(root, security) {
  if (!ruleEnabled(security, 'sbom', true)) return { name: 'supply-chain:sbom', status: 'passed' };
  const state = await dependencyState(root);
  if (!state) return { name: 'supply-chain:sbom', status: 'passed', message: 'sem package-lock.json: nada a inventariar' };
  if (!(await exists(SBOM(root)))) return { name: 'supply-chain:sbom', status: 'passed', message: 'sem .nano/sbom.json: rode nanoctl sbom' };
  const bom = await readJson(root, path.join('.nano', 'sbom.json'));
  const recorded = bom?.metadata?.properties?.find((p) => p.name === 'nano:lockfileDigest')?.value;
  if (recorded === state.digest) return { name: 'supply-chain:sbom', status: 'passed', components: state.count };
  return {
    name: 'supply-chain:sbom',
    status: 'failed',
    message: 'SBOM desatualizado: o conjunto de dependências mudou desde a última emissão',
    fix: 'rode `nanoctl sbom` (ou `nanoctl emit`) para regerar .nano/sbom.json e versione o diff'
  };
}
