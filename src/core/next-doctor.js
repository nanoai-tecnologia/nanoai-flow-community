import { call, human, guard, finish } from './next.js';

// Doctor branch of the transition table (RF-02b): up to three corrections,
// highest severity first, always including the weakest point of the oracle
// (capability:oracle) when there is one — a weak verifier caps the hit rate.

const ACTIONS = {
  'instalação válida': () => call('nano_init', {}, 'instalação ausente ou vazia: instanciar .nano/'),
  'hooks instalados': () => call('nano_install_hooks', {}, 'hooks pre-commit/pre-push ausentes'),
  'pre-commit hook': () => call('nano_install_hooks', {}, 'hook pre-commit ausente'),
  'receipt existente': () => call('nano_generate_receipt', {}, 'nenhum receipt: gerar evidência')
};

const ORACLE_FIX = {
  'comando check': '.nano/commands.yml: declare o comando check (gate principal).',
  'comando de testes/coverage': '.nano/commands.yml: declare o comando coverage (testes com cobertura).',
  'coverage gate (min_coverage)': '.nano/policies/quality.yml: ligue min_coverage.',
  'e2e smoke': '.nano/commands.yml: declare o comando e2e (smoke ponta a ponta).',
  'dependency audit': '.nano/commands.yml: declare o comando audit (dependências).'
};

function doctorStep(entry) {
  const action = ACTIONS[entry.item];
  if (action) return action();
  const where = entry.level ? `nível ${entry.level}, ` : '';
  return human(`doctor: ${entry.item} (${where}${entry.stage})`, [`${entry.item}: corrija o item ${entry.stage} apontado pelo doctor.`]);
}

function oracleStep(name) {
  return human(`oráculo fraco: ${name}`, [ORACLE_FIX[name] ?? `${name}: reforce o oráculo do projeto.`]);
}

function bySeverity(missing) {
  return [...missing].sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
}

export function nextForDoctor(doctor = {}, oracle = {}, ctx = {}) {
  const stop = guard(ctx);
  if (stop) return finish([stop], ctx);
  const doctorSteps = bySeverity(doctor.missing ?? []).map(doctorStep);
  const oracleSteps = (oracle.missing ?? []).map(oracleStep);
  const head = doctorSteps.slice(0, oracleSteps.length ? 2 : 3);
  const steps = [...head, ...oracleSteps, ...doctorSteps.slice(head.length)];
  return finish(steps, ctx);
}
