// Actionable correction for every failed gate (spec 005, RF-21): 1 to 3 lines,
// file and rule first, never raw command output. A small model fixes faster
// from "src/a.js:12: no_debug_code — remove it" than from a 300-line log.

const LINE_MAX = 160;

function clip(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > LINE_MAX ? `${value.slice(0, LINE_MAX - 1)}…` : value;
}

const at = (finding) => `${finding?.file ?? '?'}${finding?.line ? `:${finding.line}` : ''}`;
const first = (check) => (Array.isArray(check.findings) ? check.findings[0] : undefined);
const more = (check) => (check.findings?.length > 1 ? [`+${check.findings.length - 1} ocorrência(s) da mesma regra; corrija todas.`] : []);

function findingFix(rule, advice) {
  return (check) => [`${at(first(check))}: ${rule}${first(check)?.rule ? ` (${first(check).rule})` : ''} — ${advice}`, ...more(check)];
}

function commandFix(name, advice) {
  return () => [`.nano/commands.yml ${name}: ${advice}`, `rode nano_check { action: "command", name: "${name}" } para ver a saída completa.`];
}

function gapFix(check) {
  const gap = (check.gaps ?? []).find((item) => ['blocker', 'high'].includes(item.severity)) ?? check.gaps?.[0];
  if (!gap) return [`${check.name}: reprovado; rode a capability isolada para detalhes.`];
  return [`${gap.entityId ?? gap.kind}: ${gap.kind} — ${gap.message}`];
}

function contractFix(check) {
  const finding = first(check);
  return [`${finding?.file ?? 'contracts/'}: contrato inválido — ${finding?.error ?? check.message ?? 'corrija o JSON/schema'}`, ...more(check)];
}

function messageFix(where) {
  return (check) => {
    const finding = first(check);
    return [`${finding?.file ?? where}: ${finding?.message ?? check.message ?? 'reprovado'}`, ...more(check)];
  };
}

function scopeFix(check) {
  const role = check.name.split(':').at(-1);
  const file = check.violations?.[0] ?? check.message ?? '?';
  return [`${file}: fora do escopo do papel ${role} (.nano/agents/${role}.yml) — reverta ou peça outro papel.`];
}

function functionFix(check) {
  const [, rel, name] = check.name.split(':');
  return [`${rel}:${check.line ?? '?'}: max_function_lines (quality.yml) — ${name} tem ${check.message}; extraia funções auxiliares.`];
}

const EXACT = {
  'security:secret-scan': findingFix('secret_scan', 'remova o segredo e leia de variável de ambiente.'),
  'quality:no-debug-code': findingFix('no_debug_code', 'remova o código de debug.'),
  'security:prompt-injection': findingFix('prompt_injection_scan', 'remova a instrução embutida ou marque o trecho permitido.'),
  'contracts:valid': contractFix,
  'workitems:spec-link': findingFix('require_spec_link', 'vincule a spec (specs/NNN-slug) no work item.'),
  'agents:scope': messageFix('.nano/agents/'),
  'agents:tool-permission': messageFix('.nano/agents/'),
  'git:branch-convention': (check) => [`branch ${check.branch ?? '?'}: branch_convention (architecture.yml) — use feat|fix|chore|hotfix|release/<slug>.`],
  'architecture:neutrality': messageFix('.nano/neutrality.yml'),
  'operations:observability': messageFix('.nano/observability.yml'),
  'capability:observability': messageFix('.nano/observability.yml'),
  'operations:observability-evidence': messageFix('.nano/observability.yml'),
  'capability:trace': gapFix,
  'capability:accept': gapFix,
  'nano:project': () => ['.nano/project.yml: ausente — rode nano_setup { action: "init" } para instanciar o contrato.'],
  'verification:proof': (check) => [`require_verification_proof (quality.yml): ${check.message ?? 'sem prova'}.`, 'rode o check completo (sem --skip-project-commands) e gere o receipt.'],
  'commands:check': (check) => [`.nano/commands.yml check: ${check.message ?? 'falhou'}.`, 'rode nano_check { action: "command" } com o comando que falhou para ver a saída completa.'],
  'quality:coverage': commandFix('coverage', 'falhou ou ficou abaixo de min_coverage (quality.yml); adicione testes, não baixe o limite.'),
  'security:dependencies': commandFix('audit', 'dependência vulnerável; atualize ou substitua o pacote.'),
  'supply-chain:sbom': (check) => [`.nano/sbom.json: ${check.message ?? 'SBOM desatualizado'} — rode nanoctl sbom e versione o diff.`],
  'quality:e2e-smoke': commandFix('e2e', 'smoke ponta a ponta falhou; corrija o fluxo quebrado.'),
  'static:file-lines': () => ['max_file_lines (quality.yml): divida os arquivos listados em file:* em módulos menores.'],
  'static:function-lines': () => ['max_function_lines (quality.yml): extraia funções auxiliares nos itens function:*.']
};

function resolver(name) {
  if (EXACT[name]) return EXACT[name];
  if (name.startsWith('function:')) return functionFix;
  if (name.startsWith('file:')) return (check) => [`${name.slice(5)}: max_file_lines (quality.yml) — ${check.message}; divida em módulos menores.`];
  if (name.startsWith('agents:scope:')) return scopeFix;
  return null;
}

export function fixFor(check) {
  if (Array.isArray(check.fix) && check.fix.length) return check.fix.slice(0, 3).map(clip);
  const resolve = resolver(check.name);
  const lines = resolve ? resolve(check) : [`${check.name}: ${check.message ?? 'reprovado'} — corrija e repita o check.`];
  return lines.filter(Boolean).slice(0, 3).map(clip);
}

export function withFixes(checks = []) {
  return checks.map((check) => (check.status === 'failed' ? { ...check, fix: fixFor(check) } : check));
}
