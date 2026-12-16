import path from 'node:path';
import { createHash } from 'node:crypto';
import { readText } from './fs.js';
import { matchesAny } from './scope.js';
import { extractImports } from './analyzers/imports.js';

// QG-02 — architecture:fitness. Dependency/layer rules (the role dependency-
// cruiser / ArchUnit / import-linter play per stack), checked offline against
// the project's own import edges. Layers are path globs; a `forbidden` edge
// from layer A to layer B fails when a file in A imports a file in B. Opt-in via
// `.nano/policies/architecture.yml`; baseline/shrink-only comes for free because
// the gate runs as a policy gate (applyBaseline + `baseline create` accept the
// current debt and only new edges fail). Resolves relative-path imports (JS/TS
// and kin); module-name imports (bare packages) are left to the stack's own tool.

export function parseFitness(raw) {
  const layers = raw?.layers && typeof raw.layers === 'object' ? raw.layers : {};
  const forbidden = new Set((Array.isArray(raw?.forbidden) ? raw.forbidden : []).filter((edge) => edge?.from && edge?.to).map((edge) => `${edge.from}->${edge.to}`));
  return { mode: raw?.mode === 'advisory' ? 'advisory' : 'enforce', layers, forbidden };
}

function layerOf(rel, layers) {
  for (const [name, glob] of Object.entries(layers)) if (matchesAny(rel, [glob])) return name;
  return null;
}

// Relative import → project-relative target path (no extension needed: layer
// globs match by prefix). A bare package or a non-path spec resolves to null.
export function resolveTarget(srcRel, spec) {
  if (typeof spec !== 'string' || !spec.startsWith('.')) return null;
  const dir = path.posix.dirname(srcRel.split(path.sep).join('/'));
  return path.posix.normalize(path.posix.join(dir, spec)).replace(/^\.\//, '');
}

function fileEdges(rel, text, policy) {
  const srcLayer = layerOf(rel, policy.layers);
  if (!srcLayer) return [];
  const out = [];
  for (const spec of extractImports(rel, text)) {
    const target = resolveTarget(rel, spec);
    const dstLayer = target && layerOf(target, policy.layers);
    const rule = dstLayer ? `${srcLayer}->${dstLayer}` : null;
    if (rule && policy.forbidden.has(rule)) out.push({ file: rel, rule, target, fix: `${rel}: importa ${target} — proibido ${rule}; inverta a dependência ou aceite com baseline` });
  }
  return out;
}

// Forbidden edges across the listed code files.
export async function archFindings(root, files, policy) {
  const findings = [];
  for (const file of files) {
    // Project-relative POSIX path: layer globs use `/`, so a Windows `\` path
    // would match no layer and silently drop every edge.
    const rel = path.relative(root, file).split(path.sep).join('/');
    findings.push(...fileEdges(rel, await readText(file), policy));
  }
  return findings;
}

export const fitnessDigest = (policy) => createHash('sha256').update(JSON.stringify({ layers: policy.layers, forbidden: [...policy.forbidden].sort() })).digest('hex');

// Policy gate: judged by applyBaseline (enforce) so only new edges fail; advisory
// downgrades to a report. `files` is the analyzable listing the caller already has.
export async function archFitnessGate(root, architecture, files) {
  const raw = architecture?.rules?.fitness;
  if (!raw || !(raw.enabled ?? true)) return { name: 'architecture:fitness', status: 'passed' };
  const policy = parseFitness(raw);
  if (!Object.keys(policy.layers).length || !policy.forbidden.size) return { name: 'architecture:fitness', status: 'passed', message: 'fitness sem layers/forbidden definidos' };
  const findings = await archFindings(root, files, policy);
  if (policy.mode === 'advisory') return { name: 'architecture:fitness', status: 'passed', mode: 'advisory', advisories: findings };
  const gate = { name: 'architecture:fitness', status: findings.length ? 'failed' : 'passed', findings };
  return findings.length ? { ...gate, fix: findings.slice(0, 3).map((item) => item.fix) } : gate;
}
