// Single source of truth for the kernel capabilities.
// Rule architecture-mcp-core: CLI and MCP are thin shells over the core, and
// every capability shows up on both surfaces. The CLI help and the parity test
// derive from here — a new capability missing either end breaks the build.

export const CAPABILITIES = [
  { name: 'init', cli: 'init', mcp: ['nano_init'], help: 'init [--yes] [--dry-run] [--scm ...] [--ci ...]' },
  { name: 'detect', cli: 'detect | stacks | inspect', mcp: ['nano_inspect_project', 'nano_detect_stacks'], help: 'detect | stacks | inspect [--resources] (stacks data-driven; --resources: capacidade da máquina)' },
  { name: 'doctor', cli: 'doctor', mcp: ['nano_doctor'], help: 'doctor [--save] [--check-update] [--detail concise|full] (saúde: presente → válido → executável → comprovado)' },
  { name: 'trace', cli: 'trace', mcp: ['nano_trace'], help: 'trace [--input arquivo]        (PRD → requisito → milestone → issue → change request)' },
  { name: 'start', cli: 'start', mcp: ['nano_start'], help: 'start <issue> [--input arquivo] [--tier trivial|standard|complex] [--detail concise|full] (gate DoR + next)' },
  { name: 'accept', cli: 'accept', mcp: ['nano_accept'], help: 'accept [--input arquivo] [--issue <id>] [--abort "<motivo>" --criteria CA-1,CA-2] (aceite no-bypass; --no-tests só valida referências; --abort devolve a issue ao humano)' },
  { name: 'overview', cli: 'overview | graph', mcp: ['nano_overview'], help: 'overview | graph [--json] [--deep] [--detail concise|full] (legado -> OVERVIEW.md; graph deps|dependents|impact|map <alvo>)' },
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
  { name: 'check', cli: 'check', mcp: ['nano_run_check'], help: 'check [--input arquivo] [--skip-project-commands] [--role <papel>] [--base <ref>] [--issue <id>] [--detail concise|full] [--ci-round] [--affected] [--affected]\n  check --integrate --issue <mãe> [--skip-project-commands] (merge verificado das subtarefas do DAG numa branch de integração)' },
  { name: 'receipt', cli: 'receipt | memory build', mcp: ['nano_generate_receipt'], help: 'receipt | memory build [--input arquivo] [--skip-project-commands] [--role <papel>] [--issue <id>] [--usage-from <transcript>] [--decisions <arquivo.json>] [--detail concise|full]\n  receipt stats [--by tier|model] [--since <data>] | receipt migrate | receipt verify [--json]' },
  { name: 'ci', cli: 'ci generate', mcp: ['nano_generate_ci'], help: 'ci generate --provider <provider>' },
  { name: 'spec', cli: 'spec create', mcp: ['nano_create_spec', 'nano_list_specs'], help: 'spec create <nome> | spec list' },
  { name: 'adr', cli: 'adr create', mcp: ['nano_create_adr'], help: 'adr create <título>' },
  { name: 'worktree', cli: 'worktree create', mcp: ['nano_create_worktree'], help: 'worktree create <tipo> <id> <título> (checkout/índice/HEAD separados; runtime compartilhado)' },
  { name: 'work-item', cli: 'work-item create', mcp: ['nano_create_work_item', 'nano_decompose_work_item'], help: 'work-item create <título> [--spec NNN-slug] [--milestone M1] [--tier trivial|standard|complex]\n  work-item decompose <título|issue> [--spec NNN-slug] (issue com subtarefas no trace-input: plano DAG em ondas)' },
  { name: 'change-request', cli: 'change-request create', mcp: ['nano_create_change_request', 'nano_review_change_request'], help: 'change-request create --title <t> --from <b> --to <b> [--provider ...]\n  change-request review <id> --state <...> [--note <n>]' },
  { name: 'scm', cli: 'scm status | change-request status | ci status | review comments', mcp: ['nano_scm_status'], help: 'scm status | change-request status | ci status | review comments [--provider github|gitlab|bitbucket|azure] [--branch <b>] [--id <pr>] [--logs] [--json]\n  (lê o SCM remoto em JSON; cada provedor liga quando há credencial, senão devolve hint)' },
  { name: 'scaffold', cli: 'scaffold', mcp: ['nano_scaffold'], help: 'scaffold                       (estrutura de referência do squad)' },
  { name: 'hooks', cli: 'hooks install', mcp: ['nano_install_hooks'], help: 'hooks install                  (pre-commit e pre-push com os gates)' },
  { name: 'baseline', cli: 'baseline create', mcp: ['nano_create_baseline'], help: 'baseline create                (aceita a dívida atual; união monotônica)' },
  { name: 'scope', cli: 'scope check', mcp: ['nano_check_scope'], help: 'scope check <papel> [--base <ref>] | scope roles' },
  { name: 'milestone', cli: 'milestone create', mcp: ['nano_create_milestone'], help: 'milestone create <título>' },
  { name: 'brief', cli: 'brief create', mcp: ['nano_create_brief'], help: 'brief create [título]' },
  { name: 'decision', cli: 'decision add', mcp: ['nano_add_decision'], help: 'decision add <texto>' },
  { name: 'evolve', cli: 'evolve', mcp: ['nano_generate_receipt'], help: 'evolve scan [--top N]          (auto-evolução zero-token: sinais → gaps → digest e propostas em .nano/evolution)\n  evolve verify --issue <id>     (predição × medido; veredito em variants.jsonl; errou → reverter é humano)\n  evolve scan                    # agenda semanal do projeto (cron "0 6 * * 1", CI agendado ou tarefa do host); o engine não traz agendador' }
];

// Edition per capability: where the engine lives (open core). See the
// umbrella ADR 0008 (editions by buyer). SHARED_CORE = base used by both
// editions; COMMUNITY = free, for the developer and the repository. The
// ENTERPRISE layer (company view: teams, delivery speed, team ranking,
// aggregated data) lives in the private overlay and in the separate apps
// (nanoai-flow-mcp, nanoai-flow-metabase), not in this array.
export const CAPABILITY_EDITIONS = {
  init: 'SHARED_CORE', detect: 'SHARED_CORE', doctor: 'COMMUNITY', trace: 'SHARED_CORE',
  start: 'COMMUNITY', accept: 'COMMUNITY', overview: 'COMMUNITY', assess: 'COMMUNITY',
  'onboarding-score': 'COMMUNITY', onboarding: 'COMMUNITY', bench: 'COMMUNITY',
  observability: 'SHARED_CORE', integrations: 'SHARED_CORE', emit: 'SHARED_CORE',
  sync: 'SHARED_CORE', watch: 'COMMUNITY', override: 'COMMUNITY', commands: 'SHARED_CORE',
  check: 'SHARED_CORE', receipt: 'COMMUNITY', ci: 'SHARED_CORE', spec: 'COMMUNITY',
  adr: 'COMMUNITY', worktree: 'COMMUNITY', 'work-item': 'COMMUNITY',
  'change-request': 'SHARED_CORE', scm: 'COMMUNITY', scaffold: 'COMMUNITY', hooks: 'COMMUNITY',
  baseline: 'SHARED_CORE', scope: 'SHARED_CORE', milestone: 'COMMUNITY',
  brief: 'COMMUNITY', decision: 'COMMUNITY', evolve: 'COMMUNITY'
};

export const EDITIONS = ['SHARED_CORE', 'COMMUNITY', 'ENTERPRISE'];

export function capabilityEdition(name) {
  return CAPABILITY_EDITIONS[name] ?? 'UNDECIDED';
}

// Commercial OFFERING (what each product documents/emits/presents), distinct
// from edition (where the engine lives). ADR 0008 splits by buyer, not by
// feature: Community is the whole core for the developer and the repository
// (full SDD, repository analysis, full doctor, local data that never leaves
// the machine). Enterprise adds what only makes sense above one repository:
// advanced stack packs, specialized roles, organizational policies,
// the Intelligence MCP and the nanoai-flow-intelligence skill — overlay
// content, not CLI capabilities. Remote SCM (change requests, CI, review) is
// Community since the human decision of 2026-11-27 (umbrella ADR 0012),
// enabled per provider by the credential found (scm.js).
export const OFFERINGS = ['COMMUNITY', 'ENTERPRISE'];

export const CAPABILITY_OFFERING = {
  // Nano Engine: local flow and the infrastructure the check needs.
  init: 'COMMUNITY', detect: 'COMMUNITY', emit: 'COMMUNITY', sync: 'COMMUNITY',
  start: 'COMMUNITY', check: 'COMMUNITY', accept: 'COMMUNITY', receipt: 'COMMUNITY',
  hooks: 'COMMUNITY', commands: 'COMMUNITY', trace: 'COMMUNITY', watch: 'COMMUNITY',
  ci: 'COMMUNITY', baseline: 'COMMUNITY', scope: 'COMMUNITY', override: 'COMMUNITY',
  observability: 'COMMUNITY', integrations: 'COMMUNITY',
  // Full SDD (ADR 0008 §2).
  spec: 'COMMUNITY', adr: 'COMMUNITY', 'work-item': 'COMMUNITY', milestone: 'COMMUNITY',
  brief: 'COMMUNITY', decision: 'COMMUNITY', worktree: 'COMMUNITY', scaffold: 'COMMUNITY',
  'change-request': 'COMMUNITY', scm: 'COMMUNITY',
  // Repository analysis with local maturity and history (ADR 0008 §2).
  overview: 'COMMUNITY', assess: 'COMMUNITY', onboarding: 'COMMUNITY',
  'onboarding-score': 'COMMUNITY', bench: 'COMMUNITY', doctor: 'COMMUNITY',
  // Self-evolution cycle (spec 007 C1): local signals, nothing leaves the machine.
  evolve: 'COMMUNITY'
};

// A capability with no declared offering is not exposed by Community: new
// surface must be classified on purpose (the parity test enforces it).
export function capabilityOffering(name) {
  return CAPABILITY_OFFERING[name] ?? 'ENTERPRISE';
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

// Note pointing at the Enterprise commands (Community offering only). Empty
// when every capability is offered in Community.
function enterpriseNote() {
  const roots = CAPABILITIES.filter((c) => capabilityOffering(c.name) === 'ENTERPRISE')
    .map((c) => c.cli.split(/[\s|]+/).filter(Boolean)[0]);
  if (!roots.length) return [];
  return ['', 'Enterprise (requer overlay — nanoai.com.br):', `  ${[...new Set(roots)].join(' ')}`];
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
    ...(community ? enterpriseNote() : []),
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
