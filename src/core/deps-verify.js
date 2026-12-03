import path from 'node:path';
import { readText, exists } from './fs.js';

// Spec 008 (09-1): deps:verify flags a dependency the agent added that no
// registry would resolve (hallucinated / slopsquatted) or that is not pinned.
// Deterministic and offline: it compares package.json against the lockfile, so
// a name that is not locked never silently installed. Zero-token, no network.

const UNPINNED = /^(\*|latest|x|^$)$/i;

async function readJson(root, rel) {
  if (!(await exists(path.join(root, rel)))) return null;
  try { return JSON.parse(await readText(path.join(root, rel))); } catch { return null; }
}

// Names the npm lockfile resolved: v2/v3 `packages` keys (node_modules/<name>,
// scoped kept whole) and v1 `dependencies` keys.
function lockedNames(lock) {
  const names = new Set(Object.keys(lock.dependencies ?? {}));
  for (const key of Object.keys(lock.packages ?? {})) {
    const at = key.lastIndexOf('node_modules/');
    if (at >= 0) names.add(key.slice(at + 'node_modules/'.length));
  }
  return names;
}

/** { status, findings?, reason? }: fails on a dep missing from the lockfile or pinned to a moving tag. */
export async function depsVerify(root) {
  const pkg = await readJson(root, 'package.json');
  if (!pkg) return { status: 'skipped', reason: 'sem package.json' };
  const lock = await readJson(root, 'package-lock.json');
  if (!lock) return { status: 'skipped', reason: 'sem package-lock.json: rode a instalação e versione o lockfile para verificar' };
  const locked = lockedNames(lock);
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}), ...(pkg.optionalDependencies ?? {}) };
  const findings = [];
  for (const [name, spec] of Object.entries(deps)) {
    const text = String(spec).trim();
    if (/^(file:|link:|workspace:|git\+|https?:)/.test(text)) continue; // local/workspace/url: not a registry name
    if (!locked.has(name)) findings.push({ name, kind: 'não resolvido no lockfile', spec: text });
    else if (UNPINNED.test(text)) findings.push({ name, kind: 'versão não fixada', spec: text || '(vazio)' });
  }
  if (!findings.length) return { status: 'passed', checked: Object.keys(deps).length };
  const fix = findings.map((item) => `${item.name}@${item.spec}: ${item.kind} — confirme o nome no registro, fixe a versão e rode a instalação para gravar o lockfile`);
  return { status: 'failed', findings, fix };
}

/** Gate wrapper for gates.js (`security:deps-verify`). */
export async function depsGate(root) {
  const result = await depsVerify(root);
  const message = result.status === 'failed' ? result.findings.map((item) => `${item.name} (${item.kind})`).join(', ') : result.reason;
  return { name: 'security:deps-verify', status: result.status === 'failed' ? 'failed' : 'passed', ...(message ? { message } : {}), ...(result.fix ? { fix: result.fix } : {}) };
}
