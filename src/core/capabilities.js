// Fonte única das capabilities do kernel.
// Regra arquitetura-mcp-core: CLI e MCP são cascas finas sobre o core e toda
// capability aparece nas duas superfícies. O help do CLI e o teste de paridade
// derivam daqui — capability nova sem as duas pontas quebra o build.

export const CAPABILITIES = [
  { name: 'init', cli: 'init', mcp: ['nano_init'], help: 'init [--yes] [--dry-run] [--scm ...] [--ci ...]' },
  { name: 'detect', cli: 'detect | stacks', mcp: ['nano_inspect_project', 'nano_detect_stacks'], help: 'detect | stacks                (stacks data-driven, nunca unknown)' },
  { name: 'doctor', cli: 'doctor', mcp: ['nano_doctor'], help: 'doctor [--save] [--check-update] (saúde: presente → válido → executável → comprovado)' },
  { name: 'trace', cli: 'trace', mcp: ['nano_trace'], help: 'trace [--input arquivo]        (PRD → requisito → milestone → issue → change request)' },
  { name: 'start', cli: 'start', mcp: ['nano_start'], help: 'start <issue> [--input arquivo] (gate DoR: issue pronta p/ codar? emite protocolo)' },
  { name: 'accept', cli: 'accept', mcp: ['nano_accept'], help: 'accept [--input arquivo]       (aceite no-bypass; --no-tests só valida referências)' },
  { name: 'overview', cli: 'overview', mcp: ['nano_overview'], help: 'overview [--json] [--deep]     (legado -> OVERVIEW.md; --deep anexa protocolo p/ agent host)' },
  { name: 'assess', cli: 'assess', mcp: ['nano_assess'], help: 'assess [--json] [--deep]       (gaps -> MIGRATION.md ordenado por severidade com fixes)' },
  { name: 'onboarding-score', cli: 'onboarding-score', mcp: ['nano_onboarding_score'], help: 'onboarding-score               (auto-suficiência dev/agent + tool-coverage cross-IDE)' },
  { name: 'onboarding', cli: 'onboarding', mcp: ['nano_onboarding'], help: 'onboarding                     (gera ONBOARDING.md do estado real)' },
  { name: 'bench', cli: 'bench', mcp: ['nano_bench'], help: 'bench [--stack <id>]           (acertividade com/sem kernel -> BENCH.md)' },
  { name: 'observability', cli: 'observability', mcp: ['nano_observability'], help: 'observability [--run]          (prova contrato do projeto; sem fornecedor embutido)' },
  { name: 'integrations', cli: 'integrations', mcp: ['nano_integrations'], help: 'integrations [--run] [--event <e>] (adapters opt-in do projeto; só command_ref catalogado)' },
  { name: 'emit', cli: 'emit', mcp: ['nano_emit'], help: 'emit [--ide agents|codex|claude|cursor|copilot|windsurf|zed|jetbrains|all|auto] [--dry-run]' },
  { name: 'sync', cli: 'sync', mcp: ['nano_sync'], help: 'sync [--apply] [--force]       (sync 3-way; dry-run por padrão)' },
  { name: 'watch', cli: 'watch', mcp: ['nano_watch_status'], help: 'watch [--daemon] | watch status' },
  { name: 'override', cli: 'override add', mcp: ['nano_log_override'], help: 'override add <nota> | override stats' },
  { name: 'commands', cli: 'commands list', mcp: ['nano_list_commands', 'nano_run_command'], help: 'commands list | commands run <name>' },
  { name: 'check', cli: 'check', mcp: ['nano_run_check'], help: 'check [--input arquivo] [--skip-project-commands] [--role <papel>] [--base <ref>]' },
  { name: 'receipt', cli: 'receipt', mcp: ['nano_generate_receipt'], help: 'receipt [--input arquivo] [--skip-project-commands] [--role <papel>]' },
  { name: 'ci', cli: 'ci generate', mcp: ['nano_generate_ci'], help: 'ci generate --provider <provider>' },
  { name: 'spec', cli: 'spec create', mcp: ['nano_create_spec', 'nano_list_specs'], help: 'spec create <nome> | spec list' },
  { name: 'adr', cli: 'adr create', mcp: ['nano_create_adr'], help: 'adr create <título>' },
  { name: 'worktree', cli: 'worktree create', mcp: ['nano_create_worktree'], help: 'worktree create <tipo> <id> <título> (checkout/índice/HEAD separados; runtime compartilhado)' },
  { name: 'work-item', cli: 'work-item create', mcp: ['nano_create_work_item', 'nano_decompose_work_item'], help: 'work-item create <título> [--spec NNN-slug] [--milestone M1]\n  work-item decompose <título> [--spec NNN-slug]' },
  { name: 'change-request', cli: 'change-request create', mcp: ['nano_create_change_request', 'nano_review_change_request'], help: 'change-request create --title <t> --from <b> --to <b> [--provider ...]\n  change-request review <id> --state <...> [--note <n>]' },
  { name: 'scaffold', cli: 'scaffold', mcp: ['nano_scaffold'], help: 'scaffold                       (estrutura de referência do squad)' },
  { name: 'hooks', cli: 'hooks install', mcp: ['nano_install_hooks'], help: 'hooks install                  (pre-commit e pre-push com os gates)' },
  { name: 'baseline', cli: 'baseline create', mcp: ['nano_create_baseline'], help: 'baseline create                (aceita a dívida atual; união monotônica)' },
  { name: 'scope', cli: 'scope check', mcp: ['nano_check_scope'], help: 'scope check <papel> [--base <ref>] | scope roles' },
  { name: 'milestone', cli: 'milestone create', mcp: ['nano_create_milestone'], help: 'milestone create <título>' },
  { name: 'brief', cli: 'brief create', mcp: ['nano_create_brief'], help: 'brief create [título]' },
  { name: 'decision', cli: 'decision add', mcp: ['nano_add_decision'], help: 'decision add <texto>' }
];

// Edição comercial por capability (open-core). Ver docs/community-professional-audit/03.
// SHARED_CORE = base usada por ambas as edições; COMMUNITY = gratuito.
// O diferencial PROFESSIONAL vive no overlay privado e nos apps apartados
// (nanoai-flow-mcp, nanoai-flow-metabase), não neste array.
export const CAPABILITY_EDITIONS = {
  init: 'SHARED_CORE', detect: 'SHARED_CORE', doctor: 'COMMUNITY', trace: 'SHARED_CORE',
  start: 'COMMUNITY', accept: 'COMMUNITY', overview: 'COMMUNITY', assess: 'COMMUNITY',
  'onboarding-score': 'COMMUNITY', onboarding: 'COMMUNITY', bench: 'COMMUNITY',
  observability: 'SHARED_CORE', integrations: 'SHARED_CORE', emit: 'SHARED_CORE',
  sync: 'SHARED_CORE', watch: 'COMMUNITY', override: 'COMMUNITY', commands: 'SHARED_CORE',
  check: 'SHARED_CORE', receipt: 'COMMUNITY', ci: 'SHARED_CORE', spec: 'COMMUNITY',
  adr: 'COMMUNITY', worktree: 'COMMUNITY', 'work-item': 'COMMUNITY',
  'change-request': 'SHARED_CORE', scaffold: 'COMMUNITY', hooks: 'COMMUNITY',
  baseline: 'SHARED_CORE', scope: 'SHARED_CORE', milestone: 'COMMUNITY',
  brief: 'COMMUNITY', decision: 'COMMUNITY'
};

export const EDITIONS = ['SHARED_CORE', 'COMMUNITY', 'PROFESSIONAL', 'ENTERPRISE_FUTURE'];

export function capabilityEdition(name) {
  return CAPABILITY_EDITIONS[name] ?? 'UNDECIDED';
}

// OFERTA comercial (o que cada produto documenta/emite/apresenta), distinta de
// edition (onde o motor vive). Ver docs/adr/0004. Regra: Community demonstra o
// método básico local; Professional é governança/inteligência/escala de squad.
// Vários itens seguem SHARED_CORE no motor (acoplados ao check), mas só são
// OFERTADOS no Professional — não são emitidos nem documentados na Community.
export const OFFERINGS = ['COMMUNITY', 'PROFESSIONAL'];

export const CAPABILITY_OFFERING = {
  // Community: fluxo mínimo local + infraestrutura necessária ao check.
  init: 'COMMUNITY', detect: 'COMMUNITY', emit: 'COMMUNITY', sync: 'COMMUNITY',
  start: 'COMMUNITY', check: 'COMMUNITY', accept: 'COMMUNITY', receipt: 'COMMUNITY',
  hooks: 'COMMUNITY', doctor: 'COMMUNITY', commands: 'COMMUNITY',
  // Professional: análise avançada, governança em escala, inteligência.
  overview: 'PROFESSIONAL', assess: 'PROFESSIONAL', onboarding: 'PROFESSIONAL',
  'onboarding-score': 'PROFESSIONAL', bench: 'PROFESSIONAL', trace: 'PROFESSIONAL',
  scope: 'PROFESSIONAL', observability: 'PROFESSIONAL', integrations: 'PROFESSIONAL',
  'change-request': 'PROFESSIONAL', override: 'PROFESSIONAL',
  // SDD/artefatos e infra de adoção: reservados ao Professional na oferta inicial
  // (motor permanece disponível; ver ADR 0004 — spec/adr sao candidatos a Community).
  spec: 'PROFESSIONAL', adr: 'PROFESSIONAL', 'work-item': 'PROFESSIONAL',
  milestone: 'PROFESSIONAL', brief: 'PROFESSIONAL', decision: 'PROFESSIONAL',
  worktree: 'PROFESSIONAL', scaffold: 'PROFESSIONAL', baseline: 'PROFESSIONAL',
  ci: 'PROFESSIONAL', watch: 'PROFESSIONAL'
};

export function capabilityOffering(name) {
  return CAPABILITY_OFFERING[name] ?? 'PROFESSIONAL';
}

// Oferta a partir do 1º token da CLI (ex.: 'overview', 'change-request', 'stacks').
// Desconhecido/transporte (mcp, runtime, help) → COMMUNITY (sempre liberado).
export function offeringForCli(cmd) {
  const cap = CAPABILITIES.find((c) => c.cli.split(/[\s|]+/).filter(Boolean).includes(cmd));
  return cap ? capabilityOffering(cap.name) : 'COMMUNITY';
}

// Oferta a partir do nome da tool MCP. File-ops (MCP_ONLY) são core → COMMUNITY.
export function offeringForTool(toolName) {
  if (MCP_ONLY_TOOLS.includes(toolName)) return 'COMMUNITY';
  const cap = CAPABILITIES.find((c) => c.mcp.includes(toolName));
  return cap ? capabilityOffering(cap.name) : 'COMMUNITY';
}

// Exceção declarada: operações de arquivo existem só no MCP porque servem ao
// agent dentro do sandbox do projeto. No CLI o humano já tem o shell.
export const MCP_ONLY_TOOLS = ['nano_read_file', 'nano_write_file', 'nano_list_files'];

// Exceção declarada: transporte não é capability — é como o kernel é servido.
export const TRANSPORT_ONLY = ['runtime start', 'mcp', 'help'];

// Nota que aponta os comandos Professional (só na oferta Community).
function professionalNote() {
  const roots = CAPABILITIES.filter((c) => capabilityOffering(c.name) === 'PROFESSIONAL')
    .map((c) => c.cli.split(/[\s|]+/).filter(Boolean)[0]);
  return ['', 'Professional (requer overlay — nanoai.com.br):', `  ${[...new Set(roots)].join(' ')}`];
}

export function renderHelp(edition = 'full') {
  const community = edition === 'community';
  const shown = community ? CAPABILITIES.filter((c) => capabilityOffering(c.name) === 'COMMUNITY') : CAPABILITIES;
  const lines = shown.map((capability) => `  ${capability.help}`);
  return [
    'Nano AI Code',
    '',
    'Commands:',
    ...lines,
    '  runtime start [--port 7844]',
    '  mcp',
    ...(community ? professionalNote() : []),
    '',
    'Exit codes: 0 sucesso; 1 gate reprovado; 2 erro operacional.'
  ].join('\n');
}
