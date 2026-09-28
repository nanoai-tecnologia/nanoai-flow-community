import { readCommands } from './config.js';
import { readQuality, ruleEnabled } from './policy.js';
import { flattenCommand } from './commands.js';

// Performance advisories for `check` (spec 004). They stay OUT of the doctor
// score: a slow check is not a nonconformity, it is a cost — the project decides.

const SERIAL_MIN_CHILDREN = 3;

function leaves(commands, name) {
  try {
    return [...new Set(flattenCommand(commands, name))];
  } catch {
    return [];
  }
}

function repeated(values) {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

function suiteReasons(commands, quality) {
  const steps = leaves(commands, 'check');
  const reasons = [];
  const shells = repeated(steps.map((step) => commands[step]?.command).filter(Boolean));
  if (shells.length) reasons.push(`mesmo comando em mais de uma etapa: ${shells.join(', ')}`);
  const coverageGate = ruleEnabled(quality, 'min_coverage', false) && Boolean(commands.coverage);
  if (steps.includes('test') && (steps.includes('coverage') || coverageGate)) reasons.push('test e coverage rodam a mesma suíte');
  if (steps.includes('coverage') && coverageGate && !ruleEnabled(quality, 'reuse_check_results', true)) reasons.push('gate min_coverage re-executa coverage (reuse_check_results desligado)');
  return reasons;
}

function duplicateAdvisory(commands, quality) {
  const reasons = suiteReasons(commands, quality);
  if (!reasons.length) return null;
  return {
    id: 'check-duplicate-suite',
    message: `check roda a suíte mais de uma vez: ${reasons.join('; ')}`,
    fix: 'tire "test" do check quando "coverage" já roda a suíte; mantenha reuse_check_results ligado'
  };
}

function serialAdvisory(check) {
  const children = check.composed_of.length;
  if (check.parallel || children < SERIAL_MIN_CHILDREN) return null;
  return {
    id: 'check-serial',
    message: `check roda ${children} etapas em série e para na 1ª falha`,
    fix: 'adicione "parallel: true" ao check se as etapas não dividem banco, porta ou diretório de saída'
  };
}

export async function checkAdvisories(root) {
  const commands = (await readCommands(root))?.commands ?? {};
  const check = commands.check;
  if (!Array.isArray(check?.composed_of)) return [];
  const quality = await readQuality(root);
  return [duplicateAdvisory(commands, quality), serialAdvisory(check)].filter(Boolean);
}
