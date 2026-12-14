import { readPolicy } from './policy.js';
import { taskDiff, addedLines, currentContent } from './diff.js';
import { DEFAULT_CRYPTO_DETECTORS, cryptoFileSource } from './pqc.js';

// The pqc:readiness gate (spec 009). Advisory by default; enforce opt-in.
// forbid_new and require_agility judge only the task diff (added lines), never
// the legacy tree — so a project is not blocked on day one. `allow` silences a
// violation with a recorded reason. No crypto is performed; detection is static.

function parsePolicy(raw = {}) {
  const agility = raw.require_agility;
  return {
    mode: raw.mode === 'enforce' ? 'enforce' : 'advisory',
    forbidNew: new Set((raw.forbid_new ?? []).map(String)),
    requireAgility: Boolean(agility && (agility.enabled ?? agility)),
    wrapperHint: agility && typeof agility === 'object' ? (agility.wrapper_hint ?? null) : null,
    allow: Array.isArray(raw.allow) ? raw.allow : Object.values(raw.allow ?? {})
  };
}

function fixFor(rule, primitive) {
  if (rule === 'pqc-forbidden') return `${primitive}: primitivo proibido em código novo — troque por alternativa não-vulnerável ou registre exceção em .nano/policies/pqc.yml (allow)`;
  return `${primitive}: algoritmo hard-coded — extraia para o wrapper configurável (require_agility) para poder trocar sem reengenharia`;
}

function lineViolations(file, text, policy, detectors) {
  const out = [];
  for (const detector of detectors) {
    if (!detector.pattern.test(text)) continue;
    const forbidden = policy.forbidNew.has(detector.primitive) || policy.forbidNew.has(detector.role);
    const hardcoded = policy.requireAgility && detector.status === 'quantum-vulnerable'
      && !(policy.wrapperHint && text.includes(policy.wrapperHint));
    const rule = forbidden ? 'pqc-forbidden' : hardcoded ? 'pqc-hardcoded' : null;
    if (rule) out.push({ rule, file, primitive: detector.primitive, role: detector.role, line: text.trim().slice(0, 80), fix: fixFor(rule, detector.primitive) });
  }
  return out;
}

async function fileLines(root, diff, file) {
  if (!cryptoFileSource(file.path)) return [];
  if (file.status === 'A') return (await currentContent(root, file.path) ?? '').split(/\r?\n/);
  return addedLines(root, diff.base, file.path);
}

async function collectViolations(root, diff, policy, detectors) {
  const out = [];
  for (const file of diff.files) {
    const lines = await fileLines(root, diff, file);
    for (const text of lines) out.push(...lineViolations(file.path, text, policy, detectors));
  }
  return out;
}

function allowance(policy, violation) {
  return policy.allow.find((entry) => (!entry.file || entry.file === violation.file) && (!entry.primitive || entry.primitive === violation.primitive));
}

const toAdvisory = (violation) => ({ id: violation.rule, primitive: violation.primitive, file: violation.file, message: `${violation.file}: ${violation.primitive} [${violation.role}]`, fix: violation.fix, ...(violation.reason ? { reason: violation.reason } : {}) });

export async function pqcGate(root, options = {}) {
  const policy = parsePolicy(await readPolicy(root, 'pqc'));
  const detectors = options.detectors ?? DEFAULT_CRYPTO_DETECTORS;
  const diff = await taskDiff(root, options.base, options.memo);
  const raw = diff ? await collectViolations(root, diff, policy, detectors) : [];
  const live = [];
  const silenced = [];
  for (const violation of raw) {
    const allowed = allowance(policy, violation);
    if (allowed) silenced.push({ ...violation, reason: allowed.reason ?? 'allow' });
    else live.push(violation);
  }
  if (policy.mode === 'advisory') {
    return { name: 'pqc:readiness', mode: 'advisory', status: 'passed', violations: [], advisories: [...live, ...silenced].map(toAdvisory) };
  }
  const gate = { name: 'pqc:readiness', mode: 'enforce', status: live.length ? 'failed' : 'passed', violations: live, advisories: silenced.map(toAdvisory) };
  return live.length ? { ...gate, fix: live.slice(0, 3).map((violation) => violation.fix) } : gate;
}
