// Consolidated MCP surface (spec 005, RF-29, RF-30; blueprint P3). Eight
// high-level tools with a short enum argument replace the ~40 fine-grained
// ones. A smaller tools/list costs fewer tokens on every turn and leaves a
// small model fewer wrong tools to pick. No forced grammar: plain enums and
// optional fields. The old names stay callable as aliases for one minor.

export const SURFACE = [
  {
    name: 'nano_inspect', param: 'target',
    description: 'Lê o estado do projeto sem mudar código; target escolhe o quê. Use antes de mexer.',
    actions: {
      project: 'nano_inspect_project', stacks: 'nano_detect_stacks', commands: 'nano_list_commands', specs: 'nano_list_specs',
      doctor: 'nano_doctor', overview: 'nano_overview', assess: 'nano_assess', onboarding: 'nano_onboarding',
      onboarding_score: 'nano_onboarding_score', bench: 'nano_bench', watch: 'nano_watch_status',
      observability: 'nano_observability', integrations: 'nano_integrations', scope: 'nano_check_scope', trace: 'nano_trace',
      scm: 'nano_scm_status'
    }
  },
  {
    name: 'nano_plan', param: 'action',
    description: 'Cria artefatos de planejamento (spec, ADR, work item, worktree, change request). Use antes do código.',
    actions: {
      spec: 'nano_create_spec', adr: 'nano_create_adr', work_item: 'nano_create_work_item', decompose: 'nano_decompose_work_item',
      milestone: 'nano_create_milestone', brief: 'nano_create_brief', decision: 'nano_add_decision', worktree: 'nano_create_worktree',
      change_request: 'nano_create_change_request', review: 'nano_review_change_request'
    }
  },
  { name: 'nano_start', description: 'Gate de entrada (DoR) da issue: prontidão, faixa e next. Use antes de codar.', actions: { start: 'nano_start' } },
  {
    name: 'nano_check', param: 'action', default: 'check',
    description: 'Gates do projeto (padrão), comando do catálogo ou rank de candidatas; devolve next e fix. Use após cada mudança.',
    // Spec 007 C2: `integrate` = verified merge of the decomposed issue's subtasks; same legacy tool, preset flag.
    actions: { check: 'nano_run_check', command: 'nano_run_command', rank: 'nano_rank_candidates', integrate: 'nano_run_check' },
    preset: { integrate: { integrate: true } }
  },
  // Spec 007 RF-B3-5: `abort` = the criteria cannot be met without loosening the oracle; same legacy tool, preset flag.
  {
    name: 'nano_accept', param: 'action', default: 'accept',
    description: 'Gate de saída (DoD): aceite no-bypass, oráculo íntegro; abort se só cumpre afrouxando o oráculo. Use ao concluir.',
    actions: { accept: 'nano_accept', abort: 'nano_accept' }, preset: { abort: { abort: true } }
  },
  // Spec 007 C1: `evolve` = self-evolution cycle (no issue: scan; with issue: verify).
  {
    name: 'nano_receipt', param: 'action', default: 'generate',
    description: 'Evidência: receipt (padrão), stats de custo, verify da cadeia, override humano, evolve (gaps; issue = veredito). Use ao concluir.',
    actions: { generate: 'nano_generate_receipt', stats: 'nano_generate_receipt', verify: 'nano_generate_receipt', override: 'nano_log_override', evolve: 'nano_generate_receipt' },
    // `concise`: the consolidated tool returns the compact receipt; the legacy alias stays full.
    preset: { generate: { concise: true }, stats: { stats: true }, verify: { verify: true }, evolve: { evolve: true } }
  },
  { name: 'nano_files', param: 'action', description: 'Lê, escreve ou lista arquivos na raiz do projeto (sandbox). Use sem acesso nativo a arquivos.', actions: { read: 'nano_read_file', write: 'nano_write_file', list: 'nano_list_files' } },
  {
    name: 'nano_setup', param: 'action',
    description: 'Configura o contrato .nano/ (init, hooks, CI, emit, sync); policy é humana. Use na instalação.',
    actions: { init: 'nano_init', scaffold: 'nano_scaffold', hooks: 'nano_install_hooks', baseline: 'nano_create_baseline', ci: 'nano_generate_ci', emit: 'nano_emit', sync: 'nano_sync' }
  }
];

const BY_NAME = new Map(SURFACE.map((tool) => [tool.name, tool]));

// Legacy name → { tool, action } of the consolidated surface (for `next`).
export const LEGACY = new Map(SURFACE.flatMap((tool) => Object.entries(tool.actions)
  .filter(([action]) => !(tool.preset?.[action]) || action === tool.default)
  .map(([action, legacy]) => [legacy, { tool: tool.name, action }])));

export function surfaceTool(name) {
  return BY_NAME.get(name) ?? null;
}

// Resolves a consolidated call into the legacy tool that runs it.
export function resolveSurfaceCall(name, args = {}) {
  const tool = BY_NAME.get(name);
  if (!tool) return null;
  if (!tool.param) return { legacy: Object.values(tool.actions)[0], args };
  const action = args[tool.param] ?? tool.default;
  const legacy = tool.actions[action];
  if (!legacy) throw new Error(`${name}: ${tool.param} inválido: ${action ?? '(vazio)'}. Aceitos: ${Object.keys(tool.actions).join(', ')}`);
  const { [tool.param]: _drop, ...rest } = args;
  return { legacy, args: { ...rest, ...(tool.preset?.[action] ?? {}) } };
}

// Rewrites a `next` step from legacy names to the consolidated surface.
export function surfaceStep(step) {
  const target = step?.tool ? LEGACY.get(step.tool) : null;
  if (!target) return step;
  const tool = BY_NAME.get(target.tool);
  const args = tool.param ? { [tool.param]: target.action, ...step.args } : step.args;
  return { ...step, tool: target.tool, args };
}
