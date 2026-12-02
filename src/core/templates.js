export function projectTemplate(input, ciPath = '.nano/ci/local-check.sh') {
  return `project:\n  name: ${input.name}\n  type: ${input.type}\n  profile: ${input.profile}\n  stack_defined_by: user\nstack:\n  mode: user-defined\n  languages:\n    - ${input.language}\n  framework: ${input.framework}\n  package_manager: ${input.packageManager}\nstructure:\n  mode: existing-project\n  preserve_current_structure: true\ncommands:\n  source: .nano/commands.yml\nscm:\n  provider: ${input.scm}\n  default_branch: main\nci:\n  provider: ${input.ci}\n  mode: generated\n  config_path: ${ciPath}\nagents:\n  targets:\n    - agents\nreceipts:\n  path: .nano/receipts\ngraph:\n  # Contexto semente do start: arquivos inteiros até este orçamento (tokens = bytes/4).\n  seed_budget_tokens: 8000\n  # check --affected estreita por símbolo quando só corpos de função mudaram (padrão false).\n  symbol_affected: false
# Ciclo de auto-evolução (spec 007 C1): nanoctl evolve scan pela agenda do projeto.\nevolution:\n  top: 5\n  window_days: 14\n  # eval_results: caminho/do/matrix.json\n`;
}

const RUNTIME_TYPES = new Set(['api', 'application', 'saas', 'service', 'web']);

export function observabilityTemplate(input) {
  const type = String(input.type ?? 'custom').toLowerCase();
  if (!RUNTIME_TYPES.has(type)) return `schema_version: 1.0\nrequired: false\nreason: Projeto do tipo ${type} declarou não operar runtime observável.\n`;
  return `schema_version: 1.0\nrequired: true\nowner: project-team\nsignals:\n  - health\nverification:\n  command_ref: observability\nrunbooks:\n  - docs/operations/observability.md\n`;
}

export const neutralityTemplate = `schema_version: 1.0
enforce: true
scan_paths:
  - .nano/model
`;

export const observabilityRunbook = `# Operação e observabilidade

O projeto escolhe ferramentas, destinos, retenção e alertas. O Nano Flow verifica somente o contrato em \`.nano/observability.yml\` e executa o \`command_ref\` do catálogo quando solicitado.

Para projetos com runtime, documente aqui sinais, condições de falha, responsáveis, resposta a incidentes e como validar a integração.
`;

export function commandsTemplate(pm) {
  const run = pm === 'npm' ? 'npm run' : pm === 'yarn' ? 'yarn' : pm === 'bun' ? 'bun run' : 'pnpm';
  return `commands:\n  install:\n    description: Instala dependências.\n    command: ${pm ? `${pm} install` : 'echo "configure install"'}\n    safe: true\n    timeout_seconds: 300\n  lint:\n    description: Roda lint.\n    command: ${run} lint\n    safe: true\n    timeout_seconds: 180\n  typecheck:\n    description: Verifica tipos.\n    command: ${run} typecheck\n    safe: true\n    timeout_seconds: 180\n  test:\n    description: Roda testes.\n    command: ${run} test\n    safe: true\n    timeout_seconds: 300\n  coverage:\n    description: Roda coverage.\n    command: ${run} test:coverage\n    safe: true\n    timeout_seconds: 300\n  build:\n    description: Gera build.\n    command: ${run} build\n    safe: true\n    timeout_seconds: 300\n  audit:\n    description: Auditoria de dependências (falha em vuln high/critical).\n    command: ${pm ? `${pm} audit --audit-level=high` : 'echo "configure audit"'}\n    safe: true\n    timeout_seconds: 180\n  e2e:\n    description: Smoke E2E do fluxo crítico.\n    command: ${run} e2e\n    safe: true\n    timeout_seconds: 600\n  check:\n    description: Validação completa.\n    safe: true\n    composed_of:\n      - lint\n      - typecheck\n      - test\n      - coverage\n      - build\nforbidden_commands:\n  force_push:\n    pattern: git push --force\n    reason: Push forçado exige autorização humana.\n  no_verify:\n    pattern: --no-verify\n    reason: Não é permitido pular hooks.\n`;
}

export const permissionsTemplate = `agent:\n  mode: autopilot\nautonomy:\n  can_read: true\n  can_write: true\n  can_run_safe_tasks: true\n  can_create_branch: true\n  can_commit: true\n  can_open_change_request: true\nhuman_approval_required:\n  - deploy_production\n  - reset_database\n  - delete_database\n  - force_push\n  - modify_guardrails\n# Autonomia por classe de ação (spec 007): plano de dados auto|human; plano de controle é sempre humano (auto é ignorado).\naction_autonomy:\n  data:\n    patch_code: auto\n    rerun_checks: auto\n    update_board: auto\n    open_pr: auto\n    record_evidence: auto\n  control:\n    ci_config: human\n    repo_governance: human\n    harness_config: human\n    policies: human\n    permissions: human\n    gates: human\n    budgets: human\n    eval_suite: human\n    merge_production: human\n    deploy_production: human\n    secrets: human\n    data_migrations: human\n    publish: human\nrequired_before_done:\n  - run_check\n  - generate_receipt\n`;

export const qualityPolicy = `# exclude: globs fora da análise estática, só para artefato gerado e versionado (bundle que o deploy usa sem rodar o empacotador). O .gitignore já é honrado; dívida real vai para o baseline.\nexclude: []\nrules:\n  max_file_lines:\n    enabled: true\n    value: 300\n  max_function_lines:\n    enabled: true\n    value: 20\n  min_coverage:\n    enabled: true\n    minimum: 80\n  no_debug_code:\n    enabled: true\n  no_done_without_receipt:\n    enabled: true\n  context_budget:\n    enabled: true\n    # Trechos de regra condicional aceitos pelo aviso context:conditional-rules.\n    conditional_allow: []\n  hidden_checks:\n    # Critérios ocultos (hidden: true) e canários: testes em <dir>/<issue>/<critério>/, fora do alcance do agente.\n    dir: .nano/hidden\n  # Mutação restrita ao diff no accept --issue: bloqueio em complex; inclua standard em tiers para ter o aviso lá também. Precisa de affected_command no comando test.\n  mutation:\n    enabled: true\n    tiers:\n      - complex\n    max_mutants: 20\n    max_tests: 8\n    budget_seconds: 120\n`;

export const securityPolicy = `rules:\n  block_destructive_commands:\n    enabled: true\n  block_no_verify:\n    enabled: true\n  require_human_for_deploy:\n    enabled: true\n  secret_scan:\n    enabled: true\n  prompt_injection_scan:\n    enabled: true\n`;

export const architecturePolicy = `architecture:\n  mode: project-defined\nrules:\n  preserve_current_structure:\n    enabled: true\n  no_large_files:\n    enabled: true\n  require_spec_link:\n    enabled: true\n  branch_convention:\n    enabled: true\n`;
