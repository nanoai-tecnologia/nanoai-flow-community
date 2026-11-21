// Single source of truth for the kernel capabilities.
// Rule architecture-mcp-core: CLI and MCP are thin shells over the core, and
// every capability shows up on both surfaces. The CLI help and the parity test
// derive from here — a new capability missing either end breaks the build.

export const CAPABILITIES = [
  { name: 'init', cli: 'init', mcp: ['nano_init'], help: 'init [--yes] [--dry-run] [--scm ...] [--ci ...]' },
  { name: 'detect', cli: 'detect | stacks', mcp: ['nano_inspect_project', 'nano_detect_stacks'], help: 'detect | stacks                (stacks data-driven, nunca unknown)' },
  { name: 'doctor', cli: 'doctor', mcp: ['nano_doctor'], help: 'doctor [--save] [--check-update] [--detail concise|full] (saúde: presente → válido → executável → comprovado)' },
  { name: 'trace', cli: 'trace', mcp: ['nano_trace'], help: 'trace [--input arquivo]        (PRD → requisito → milestone → issue → change request)' },
  { name: 'start', cli: 'start', mcp: ['nano_start'], help: 'start <issue> [--input arquivo] [--tier trivial|standard|complex] [--detail concise|full] (gate DoR + next)' },
  { name: 'accept', cli: 'accept', mcp: ['nano_accept'], help: 'accept [--input arquivo] [--issue <id>] (aceite no-bypass; --no-tests só valida referências)' },
  { name: 'overview', cli: 'overview', mcp: ['nano_overview'], help: 'overview [--json] [--deep] [--detail concise|full] (legado -> OVERVIEW.md)' },
  { name: 'assess', cli: 'assess', mcp: ['nano_assess'], help: 'assess [--json] [--deep]       (gaps -> MIGRATION.md ordenado por severidade com fixes)' },
  { name: 'onboarding-score', cli: 'onboarding-score', mcp: ['nano_onboarding_score'], help: 'onboarding-score               (auto-suficiência dev/agent + tool-coverage cross-IDE)' },
  { name: 'onboarding', cli: 'onboarding', mcp: ['nano_onboarding'], help: 'onboarding                     (gera ONBOARDING.md do estado real)' },
  { name: 'bench', cli: 'bench', mcp: ['nano_bench'], help: 'bench [--stack <id>]           (acertividade com/sem kernel -> BENCH.md)' },
  { name: 'observability', cli: 'observability', mcp: ['nano_observability'], help: 'observability [--run]          (prova contrato do projeto; sem fornecedor embutido)' },
  { name: 'integrations', cli: 'integrations', mcp: ['nano_integrations'], help: 'integrations [--run] [--event <e>] (adapters opt-in do projeto; só command_ref catalogado)' },
  { name: 'emit', cli: 'emit', mcp: ['nano_emit'], help: 'emit [--ide agents|codex|claude|cursor|copilot|windsurf|zed|jetbrains|all|auto] [--dry-run]' },
  { name: 'sync', cli: 'sync', mcp: ['nano_sync'], help: 'sync [--apply] [--force]       (sync 3-way; dry-run por padrão)' },
  { name: 'watch', cli: 'watch', mcp: ['nano_watch_status'], help: 'watch [--daemon] | watch status' },
  { name: 'override', cli: 'override add', mcp: ['nano_log_override'], help: 'override add <nota> [--issue <id> --finding <achado>] | override stats' },
  { name: 'commands', cli: 'commands list', mcp: ['nano_list_commands', 'nano_run_command'], help: 'commands list | commands run <name>' },
  { name: 'check', cli: 'check', mcp: ['nano_run_check'], help: 'check [--input arquivo] [--skip-project-commands] [--role <papel>] [--base <ref>] [--issue <id>] [--detail concise|full] [--ci-round]' },
  { name: 'receipt', cli: 'receipt', mcp: ['nano_generate_receipt'], help: 'receipt [--input arquivo] [--skip-project-commands] [--role <papel>] [--issue <id>] [--usage-from <transcript>] [--decisions <arquivo.json>] [--detail concise|full]\n  receipt stats [--by tier|model] [--since <data>] | receipt migrate' },
  { name: 'ci', cli: 'ci generate', mcp: ['nano_generate_ci'], help: 'ci generate --provider <provider>' },
  { name: 'spec', cli: 'spec create', mcp: ['nano_create_spec', 'nano_list_specs'], help: 'spec create <nome> | spec list' },
  { name: 'adr', cli: 'adr create', mcp: ['nano_create_adr'], help: 'adr create <título>' },
  { name: 'worktree', cli: 'worktree create', mcp: ['nano_create_worktree'], help: 'worktree create <tipo> <id> <título> (checkout/índice/HEAD separados; runtime compartilhado)' },
  { name: 'work-item', cli: 'work-item create', mcp: ['nano_create_work_item', 'nano_decompose_work_item'], help: 'work-item create <título> [--spec NNN-slug] [--milestone M1] [--tier trivial|standard|complex]\n  work-item decompose <título> [--spec NNN-slug]' },
  { name: 'change-request', cli: 'change-request create', mcp: ['nano_create_change_request', 'nano_review_change_request'], help: 'change-request create --title <t> --from <b> --to <b> [--provider ...]\n  change-request review <id> --state <...> [--note <n>]' },
  { name: 'scaffold', cli: 'scaffold', mcp: ['nano_scaffold'], help: 'scaffold                       (estrutura de referência do squad)' },
  { name: 'hooks', cli: 'hooks install', mcp: ['nano_install_hooks'], help: 'hooks install                  (pre-commit e pre-push com os gates)' },
  { name: 'baseline', cli: 'baseline create', mcp: ['nano_create_baseline'], help: 'baseline create                (aceita a dívida atual; união monotônica)' },
  { name: 'scope', cli: 'scope check', mcp: ['nano_check_scope'], help: 'scope check <papel> [--base <ref>] | scope roles' },
  { name: 'milestone', cli: 'milestone create', mcp: ['nano_create_milestone'], help: 'milestone create <título>' },
  { name: 'brief', cli: 'brief create', mcp: ['nano_create_brief'], help: 'brief create [título]' },
  { name: 'decision', cli: 'decision add', mcp: ['nano_add_decision'], help: 'decision add <texto>' }
];

// Commercial edition per capability (open core). See
// docs/community-professional-audit/03. SHARED_CORE = base used by both
// editions; COMMUNITY = free. The PROFESSIONAL differentiator lives in the
// private overlay and in the separate apps (nanoai-flow-mcp,
// nanoai-flow-metabase), not in this array.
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

// Commercial OFFERING (what each product documents/emits/presents), distinct
// from edition (where the engine lives). See docs/adr/0004. Rule: Community
// demonstrates the basic local method; Professional is squad
// governance/intelligence/scale. Several items stay SHARED_CORE in the engine
// (coupled to the check) but are only OFFERED in Professional — they are
// neither emitted nor documented in Community.
export const OFFERINGS = ['COMMUNITY', 'PROFESSIONAL'];

export const CAPABILITY_OFFERING = {
  // Community: minimal local flow + the infrastructure the check needs.
  init: 'COMMUNITY', detect: 'COMMUNITY', emit: 'COMMUNITY', sync: 'COMMUNITY',
  start: 'COMMUNITY', check: 'COMMUNITY', accept: 'COMMUNITY', receipt: 'COMMUNITY',
  hooks: 'COMMUNITY', doctor: 'COMMUNITY', commands: 'COMMUNITY',
  // Professional: advanced analysis, governance at scale, intelligence.
  overview: 'PROFESSIONAL', assess: 'PROFESSIONAL', onboarding: 'PROFESSIONAL',
  'onboarding-score': 'PROFESSIONAL', bench: 'PROFESSIONAL', trace: 'PROFESSIONAL',
  scope: 'PROFESSIONAL', observability: 'PROFESSIONAL', integrations: 'PROFESSIONAL',
  'change-request': 'PROFESSIONAL', override: 'PROFESSIONAL',
  // SDD/artifacts and adoption infrastructure: reserved to Professional in the
  // initial offering (the engine stays available; see ADR 0004 — spec/adr are
  // Community candidates).
  spec: 'PROFESSIONAL', adr: 'PROFESSIONAL', 'work-item': 'PROFESSIONAL',
  milestone: 'PROFESSIONAL', brief: 'PROFESSIONAL', decision: 'PROFESSIONAL',
  worktree: 'PROFESSIONAL', scaffold: 'PROFESSIONAL', baseline: 'PROFESSIONAL',
  ci: 'PROFESSIONAL', watch: 'PROFESSIONAL'
};

export function capabilityOffering(name) {
  return CAPABILITY_OFFERING[name] ?? 'PROFESSIONAL';
}

// Offering from the first CLI token (e.g. 'overview', 'change-request',
// 'stacks'). Unknown/transport (mcp, runtime, help) → COMMUNITY (always open).
export function offeringForCli(cmd) {
  const cap = CAPABILITIES.find((c) => c.cli.split(/[\s|]+/).filter(Boolean).includes(cmd));
  return cap ? capabilityOffering(cap.name) : 'COMMUNITY';
}

// Offering from the MCP tool name. File-ops (MCP_ONLY) are core → COMMUNITY.
export function offeringForTool(toolName) {
  if (MCP_ONLY_TOOLS.includes(toolName)) return 'COMMUNITY';
  const cap = CAPABILITIES.find((c) => c.mcp.includes(toolName));
  return cap ? capabilityOffering(cap.name) : 'COMMUNITY';
}

// Declared exception: file operations exist only in the MCP because they serve
// the agent inside the project sandbox. On the CLI the human already has a shell.
export const MCP_ONLY_TOOLS = ['nano_read_file', 'nano_write_file', 'nano_list_files', 'nano_rank_candidates'];

// Declared exception: transport is not a capability — it is how the kernel is
// served.
export const TRANSPORT_ONLY = ['runtime start', 'mcp', 'help'];

// Note pointing at the Professional commands (Community offering only).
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

const TRANSPORT_HELP = { runtime: 'runtime start [--port 7844]', mcp: 'mcp' };

function commandUsage(cmd) {
  if (TRANSPORT_HELP[cmd]) return TRANSPORT_HELP[cmd];
  return CAPABILITIES.find((c) => c.cli.split(/[\s|]+/).filter(Boolean).includes(cmd))?.help;
}

// Help for one subcommand; an unknown command falls back to the global help.
export function renderCommandHelp(cmd, edition = 'full') {
  const usage = commandUsage(cmd);
  if (!usage) return renderHelp(edition);
  const lines = usage.split('\n').map((line) => `  nanoctl ${line.trim()}`);
  return [`Nano AI Code — ${cmd}`, '', 'Usage:', ...lines, '', 'Exit codes: 0 sucesso; 1 gate reprovado; 2 erro operacional.'].join('\n');
}
