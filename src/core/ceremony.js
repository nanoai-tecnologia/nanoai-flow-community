import { readPolicy } from './policy.js';
import { TIERS } from './next.js';

// Ceremony tiers (spec 005, RF-14..RF-18, RF-22..RF-24, RF-28). A tiny fix
// should not pay the full SDD ritual; the tier says which steps are required,
// the limits the diff must respect, the turn/token budget, best-of-N and the
// escalation and CI-round caps. Defaults below; .nano/policies/ceremony.yml
// overrides any key.

export const SENSITIVE_DEFAULTS = ['contracts/**', 'schemas/**', '**/migrations/**', '.nano/policies/**', '.nano/permissions.yml'];

export const CEREMONY_DEFAULTS = {
  schema_version: 1,
  default_tier: 'standard',
  sensitive_paths: SENSITIVE_DEFAULTS,
  escalate_after: 3,
  ci_rounds: 2,
  tiers: {
    trivial: { steps: ['check', 'receipt'], max_files: 3, max_lines: 60, allow_sensitive: false, best_of_n: 1, budget: { turns: 15 } },
    standard: { steps: ['start', 'check', 'accept', 'receipt'], max_files: 15, max_lines: 600, allow_sensitive: true, best_of_n: 1, budget: { turns: 60 } },
    complex: { steps: ['spec', 'execplan', 'start', 'check', 'accept', 'receipt'], allow_sensitive: true, best_of_n: 3 }
  }
};

const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
const list = (value, fallback) => (Array.isArray(value) && value.length ? value.map(String) : fallback);

function mergeTier(name, raw = {}) {
  const base = CEREMONY_DEFAULTS.tiers[name];
  const budget = { ...(base.budget ?? {}), ...(raw.budget && typeof raw.budget === 'object' ? raw.budget : {}) };
  return { ...base, ...raw, steps: list(raw.steps, base.steps), best_of_n: positive(raw.best_of_n, base.best_of_n), budget };
}

export function normalizeCeremony(raw = {}) {
  const tiers = Object.fromEntries(TIERS.map((name) => [name, mergeTier(name, raw.tiers?.[name])]));
  return {
    schema_version: raw.schema_version ?? 1,
    default_tier: TIERS.includes(raw.default_tier) ? raw.default_tier : CEREMONY_DEFAULTS.default_tier,
    sensitive_paths: list(raw.sensitive_paths, SENSITIVE_DEFAULTS),
    escalate_after: positive(raw.escalate_after, CEREMONY_DEFAULTS.escalate_after),
    ci_rounds: positive(raw.ci_rounds, CEREMONY_DEFAULTS.ci_rounds),
    tiers
  };
}

export async function readCeremony(root) {
  const { rules, ...raw } = await readPolicy(root, 'ceremony');
  return normalizeCeremony(raw);
}

export function tierPolicy(ceremony, tier) {
  return ceremony.tiers[tier] ?? ceremony.tiers[ceremony.default_tier];
}

// Emitted by init and proposed by sync (block YAML: the core parser does not
// read inline maps).
export const CEREMONY_TEMPLATE = `# Faixas de cerimônia (spec 005): passos exigidos, limites do diff, orçamento e best-of-N por faixa.
# A faixa vem da issue (campo tier ou label tier:<faixa>); ausente = default_tier. Subir é livre; rebaixar exige override humano.
schema_version: 1.0
default_tier: standard
escalate_after: 3
ci_rounds: 2
sensitive_paths:
  - "contracts/**"
  - "schemas/**"
  - "**/migrations/**"
  - ".nano/policies/**"
  - ".nano/permissions.yml"
tiers:
  trivial:
    steps:
      - check
      - receipt
    max_files: 3
    max_lines: 60
    allow_sensitive: false
    best_of_n: 1
    budget:
      turns: 15
  standard:
    steps:
      - start
      - check
      - accept
      - receipt
    max_files: 15
    max_lines: 600
    allow_sensitive: true
    best_of_n: 1
    budget:
      turns: 60
  complex:
    steps:
      - spec
      - execplan
      - start
      - check
      - accept
      - receipt
    allow_sensitive: true
    best_of_n: 3
`;
