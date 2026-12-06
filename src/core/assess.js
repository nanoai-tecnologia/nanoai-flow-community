import path from 'node:path';
import { writeText, exists } from './fs.js';
import { doctorScore } from './doctor.js';
import { runGates } from './gates.js';
import { renderProtocol } from './protocol.js';
import { projectLang, t } from './lang.js';

const FIXES = {
  'change request template': 'nanoctl sync --apply',
  'DoD do squad': 'nanoctl sync --apply',
  'convenção de branch': 'habilite branch_convention em .nano/policies/architecture.yml',
  'Makefile': 'nanoctl scaffold',
  '.env.example': 'nanoctl scaffold',
  'catálogo com check': 'defina o comando composto "check" em .nano/commands.yml',
  'CI configurado': 'nanoctl ci generate --provider local ou configure explicitamente o adapter do projeto',
  'SDD template': 'nanoctl sync --apply',
  'ADRs': 'nanoctl adr create "Primeira decisão"',
  'CODEOWNERS': 'nanoctl sync --apply',
  'merge produção humano': 'adicione deploy_production em human_approval_required (.nano/permissions.yml)',
  'spec-link obrigatório': 'habilite require_spec_link em .nano/policies/architecture.yml',
  'agents com escopo': 'nanoctl sync --apply',
  'skills/model versionado': 'nanoctl sync --apply && nanoctl emit',
  'secret scan': 'habilite secret_scan em .nano/policies/security.yml',
  'pre-commit hook': 'nanoctl hooks install',
  'contratos versionados': 'nanoctl sync --apply',
  'E2E smoke': 'adicione o comando "e2e" em .nano/commands.yml',
  'dependency audit': 'adicione o comando "audit" em .nano/commands.yml',
  'coverage gate': 'adicione o comando "coverage" em .nano/commands.yml',
  'neutralidade verificada': 'configure .nano/neutrality.yml e remova vínculos proibidos',
  'observabilidade declarada': 'configure .nano/observability.yml com decisão, owner, sinais, runbook e command_ref'
};

const GATE_SEVERITY = { 'security:secret-scan': 'blocker', 'architecture:neutrality': 'blocker', 'operations:observability': 'high', 'quality:no-debug-code': 'high', 'contracts:valid': 'high', 'workitems:spec-link': 'medium', 'agents:scope': 'medium', 'agents:tool-permission': 'high', 'supply-chain:sbom': 'medium', 'git:branch-convention': 'medium' };

function doctorItems(score) {
  return score.missing.map(({ level, item }) => ({
    severity: level <= 2 ? 'high' : level <= 4 ? 'medium' : 'low',
    kind: 'maturidade',
    item: `${item} (nível ${level})`,
    fix: FIXES[item] ?? 'nanoctl sync --apply'
  }));
}

function gateItems(check) {
  const failed = check.checks.filter((c) => c.status === 'failed' && GATE_SEVERITY[c.name]);
  return failed.map((c) => ({
    severity: GATE_SEVERITY[c.name],
    kind: 'gate',
    item: `${c.name}: ${JSON.stringify(c.findings ?? c.message ?? '').slice(0, 160)}`,
    fix: c.name === 'security:secret-scan' ? 'remova o segredo do código; exceções via nanoctl baseline create' : 'corrija e rode nanoctl check'
  }));
}

function advisoryItems(score) {
  return (score.advisories ?? []).map((advisory) => ({ severity: 'low', kind: advisory.kind ?? 'desempenho', item: advisory.message, fix: advisory.fix }));
}

async function baseItems(root) {
  if (await exists(path.join(root, '.nano', 'project.yml'))) return [];
  return [{ severity: 'blocker', kind: 'bootstrap', item: 'projeto sem .nano/ — contrato operacional ausente', fix: 'nanoctl init --yes' }];
}

const ORDER = { blocker: 0, high: 1, medium: 2, low: 3 };

export async function assess(root, options = {}) {
  const items = [...await baseItems(root)];
  const score = await doctorScore(root);
  // Gates only: gateItems reads gate failures (GATE_SEVERITY) and the doctor
  // score is computed above, so the capability reports would be thrown away.
  const check = await runGates(root, { skipProjectCommands: true });
  items.push(...gateItems(check), ...doctorItems(score), ...advisoryItems(score));
  items.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const lang = await projectLang(root);
  const report = { score: score.score, level: score.level, total: items.length, bySeverity: countBy(items), items, lang };
  if (options.write !== false) await writeText(path.join(root, 'MIGRATION.md'), renderMigration(root, report, options));
  return { ...report, file: options.write === false ? null : path.join(root, 'MIGRATION.md') };
}

function countBy(items) {
  const out = { blocker: 0, high: 0, medium: 0, low: 0 };
  for (const item of items) out[item.severity] += 1;
  return out;
}

function renderItems(items, severity) {
  const rows = items.filter((i) => i.severity === severity);
  if (!rows.length) return '';
  const list = rows.map((i) => `- [ ] **${i.item}**\n  - fix: \`${i.fix}\``).join('\n');
  return `\n## ${severity.toUpperCase()} (${rows.length})\n\n${list}\n`;
}

export function renderMigration(root, report, options = {}) {
  const L = t(report.lang);
  const head = `# ${L.migTitle}\n\n> ${L.migHead(report.score, report.level, report.total)}\n`;
  const body = ['blocker', 'high', 'medium', 'low'].map((s) => renderItems(report.items, s)).join('');
  const done = report.total === 0 ? `\n${L.migDone}\n` : '';
  const protocol = options.deep ? renderProtocol('assess') : '';
  return `${head}${body}${done}${protocol}`;
}
