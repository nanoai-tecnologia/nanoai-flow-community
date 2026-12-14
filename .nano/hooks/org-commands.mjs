import path from 'node:path';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

// Runtime loader for signed organizational command policies (GRD-03 mechanism;
// umbrella ADR 0012). The Enterprise overlay installs signed command packages
// (.nano/policies/org-commands.*.yml + .sig). The MECHANISM — read, verify and
// apply them at the bash gate — is CORE/anti-bypass and free; only the package
// CONTENT is overlay. This module ships verbatim as the pre-bash hook's sibling
// (.nano/hooks/org-commands.mjs), so it imports node builtins only: no src/.
//
// Signature contract reused from GRD-02 (policy-sign.js): detached ssh signature
// in .nano/policies/sig/<file>.sig, namespace nano-policy, signer in
// .nano/policies/allowed_signers, verified against the file's current bytes with
// `ssh-keygen -Y verify`. Fail-closed under security.require_signed_policies:
// a missing/divergent signature, no signers or no ssh-keygen denies the command.
// Flag off or no package installed → base rules only (blast radius zero).
//
// org-commands.*.yml shape (a map, so the simple reader below and the kernel's
// parseYaml both read it): commands:\n  <name>:\n    pattern: <regex>\n
// action: deny|ask\n    message: <pt-BR>. Aggregation is additive (never removes
// a local rule); on a name clash the stricter action wins (deny > ask).

export const POLICY_NAMESPACE = 'nano-policy';
const ORG_FILE_RE = /^org-commands\..+\.yml$/;
const POLICIES_DIR = path.join('.nano', 'policies');

function scalar(raw) {
  const value = String(raw ?? '').trim();
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  const quoted = value.length >= 2 && ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"')));
  return quoted ? value.slice(1, -1) : value;
}

function* meaningfulLines(text) {
  for (const raw of String(text ?? '').replace(/\t/g, '  ').split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !line.startsWith('#')) yield { indent: raw.match(/^ */)[0].length, line };
  }
}

// Entries of a named top-level section, each a map of scalar fields:
// `<section>:` then `  <entry>:` then `    <field>: <value>`. Enough for both
// security.yml (rules → require_signed_policies → enabled) and org-commands.
function section(text, name) {
  const out = {};
  const ctx = { inside: false, sectionIndent: -1, entry: null, entryIndent: -1 };
  for (const { indent, line } of meaningfulLines(text)) {
    if (!ctx.inside) { if (line === `${name}:`) { ctx.inside = true; ctx.sectionIndent = indent; } continue; }
    if (indent <= ctx.sectionIndent) break;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1).trim();
    if (!rest) { ctx.entry = out[key] = {}; ctx.entryIndent = indent; }
    else if (ctx.entry && indent > ctx.entryIndent) ctx.entry[key] = scalar(rest);
  }
  return out;
}

/** Org command rules as { name, re, message, ask } from a package's bytes.
 *  A malformed entry (no pattern, bad regex) is skipped — the signature, not the
 *  parse, is the security boundary; action other than `ask` denies (stricter). */
export function parseOrgCommands(text) {
  const rules = [];
  for (const [name, spec] of Object.entries(section(text, 'commands'))) {
    const pattern = spec?.pattern;
    if (typeof pattern !== 'string' || !pattern) continue;
    let re;
    try { re = new RegExp(pattern, 'i'); } catch { continue; }
    const ask = String(spec.action ?? '').toLowerCase() === 'ask';
    const message = typeof spec.message === 'string' && spec.message ? spec.message : `comando restrito pela organização (${name})`;
    rules.push({ name, re, message, ask, org: true });
  }
  return rules;
}

/** Additive union of org rules over the local base: a local rule is never
 *  removed; on a name clash the stricter action wins (deny beats ask); a new
 *  org name is appended. Local keeps its own regex and message. */
export function mergeDenyRules(base, org) {
  const merged = base.map((rule) => ({ ...rule }));
  const byName = new Map(merged.map((rule) => [rule.name, rule]));
  for (const rule of org) {
    const local = byName.get(rule.name);
    if (local) {
      local.ask = Boolean(local.ask) && Boolean(rule.ask);
    } else {
      const copy = { ...rule };
      merged.push(copy);
      byName.set(rule.name, copy);
    }
  }
  return merged;
}

/** Whether security.yml turns on require_signed_policies (opt-in, default off). */
export function requireSignedPolicies(root) {
  let text;
  try { text = readFileSync(path.join(root, POLICIES_DIR, 'security.yml'), 'utf8'); } catch { return false; }
  const rule = section(text, 'rules').require_signed_policies;
  if (rule === undefined || rule === null) return false;
  return typeof rule === 'object' ? Boolean(rule.enabled ?? false) : Boolean(rule);
}

// One ssh-keygen run; a missing binary or error comes back as data (fail-closed
// at the caller), never a throw.
function sshKeygenSync(args, input = '') {
  const res = spawnSync('ssh-keygen', args, { input, encoding: 'utf8', windowsHide: true });
  if (res.error) return { ok: false, reason: res.error.code === 'ENOENT' ? 'ssh-keygen não encontrado' : res.error.message };
  return { ok: res.status === 0, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

/** { valid, principal?, reason? } for a package's detached signature over its
 *  current bytes. Every failure path returns valid:false (fail-closed). */
export function verifyOrgSignature(root, rel, allowedSigners) {
  const sig = path.join(root, POLICIES_DIR, 'sig', `${path.basename(rel)}.sig`);
  if (!existsSync(sig)) return { valid: false, reason: 'sem assinatura' };
  if (!existsSync(allowedSigners)) return { valid: false, reason: 'sem allowed_signers (signatários permitidos)' };
  let text;
  try { text = readFileSync(path.join(root, rel), 'utf8'); } catch { return { valid: false, reason: 'policy não encontrada' }; }
  const found = sshKeygenSync(['-Y', 'find-principals', '-s', sig, '-f', allowedSigners]);
  if (!found.ok) return { valid: false, reason: found.reason ?? 'nenhum signatário confere' };
  const principals = found.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const principal of principals) {
    const result = sshKeygenSync(['-Y', 'verify', '-f', allowedSigners, '-I', principal, '-n', POLICY_NAMESPACE, '-s', sig], text);
    if (result.ok) return { valid: true, principal };
  }
  return { valid: false, reason: 'assinatura não confere com o conteúdo ou com nenhum signatário permitido' };
}

/** Installed org command packages (.nano/policies/org-commands.*.yml), sorted. */
export function listOrgCommandFiles(root) {
  let names;
  try { names = readdirSync(path.join(root, POLICIES_DIR)); } catch { return []; }
  return names.filter((name) => ORG_FILE_RE.test(name)).sort().map((name) => `${POLICIES_DIR.split(path.sep).join('/')}/${name}`);
}

/** Project root that owns .nano/, resolved from where the command runs. */
export function findProjectRoot(startDir, env = process.env) {
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  let dir = path.resolve(startDir || '.');
  for (let depth = 0; depth < 64; depth += 1) {
    if (existsSync(path.join(dir, '.nano'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(startDir || '.');
}

/** Rules to apply at the bash gate: base plus verified org packages.
 *  { rules, blocked }. blocked ({ file, reason }) means an org package could not
 *  be verified under require_signed_policies — fail-closed, deny the command. */
export function resolveBashGate(baseRules, root) {
  if (!requireSignedPolicies(root)) return { rules: baseRules, blocked: null };
  const files = listOrgCommandFiles(root);
  if (!files.length) return { rules: baseRules, blocked: null };
  const allowedSigners = path.join(root, POLICIES_DIR, 'allowed_signers');
  let org = [];
  for (const rel of files) {
    const verdict = verifyOrgSignature(root, rel, allowedSigners);
    if (!verdict.valid) return { rules: baseRules, blocked: { file: rel, reason: verdict.reason } };
    try { org = org.concat(parseOrgCommands(readFileSync(path.join(root, rel), 'utf8'))); } catch { /* signed but unreadable now: ignore content */ }
  }
  return { rules: mergeDenyRules(baseRules, org), blocked: null };
}
