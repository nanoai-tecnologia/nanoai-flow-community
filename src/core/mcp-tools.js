import path from 'node:path';
import { readText, writeText, listFiles } from './fs.js';
import { listCommands } from './commands.js';
import { runCatalogCommand } from './affected-run.js';
import { truncateOutputs } from './receipt-format.js';
import { createWorkItem, decomposeWorkItem } from './work-items.js';
import { createChangeRequest } from './scm.js';
import { scmStatus } from './scm-status.js';
import { createSpec, listSpecs } from './specs.js';
import { createAdr } from './adr.js';
import { createWorktree } from './git.js';
import { createMilestone, createBrief, appendDecision, reviewChangeRequest } from './artifacts.js';
import { checkScope } from './scope.js';
import { emit } from './emitters.js';
import { sync } from './sync.js';
import { assess } from './assess.js';
import { onboardingScore } from './onboarding.js';
import { onboardingGuide } from './onboarding-guide.js';
import { detectStacks, detectStacksDetailed } from './stacks.js';
import { bench } from './bench.js';
import { watchStatus } from './watch.js';
import { logOverride } from './overrides.js';
import { trace } from './trace.js';
import { resolveProjectPathSafe } from './path-sandbox.js';
import { assertNotHidden, hiddenDir, isHiddenPath } from './hidden-dir.js';
import { initProject } from './init.js';
import { scaffoldRepo } from './scaffold.js';
import { installHooks } from './hooks.js';
import { createBaseline } from './gates.js';
import { renderCi } from './ci.js';
import { observability } from './observability.js';
import { integrations } from './integrations.js';
import { inspectProject } from './inspect.js';
import { graphQuery } from './graph-query.js';
import { memoryBuild } from './memory.js';
import { evolveScan, evolveVerify } from './evolution.js';
import { SURFACE, resolveSurfaceCall, surfaceStep } from './mcp-surface.js';
import { checkFlow, startFlow, acceptFlow, receiptFlow, doctorFlow, overviewFlow, rankFlow, integrateFlow } from './flow.js';
import { DETAILS, conciseReceipt, detailOf } from './concise.js';
import { TIERS } from './next.js';
import { validTier } from './tier.js';

// nano_files (spec 007, RF-B3-3): the project root minus the hidden acceptance
// directory, whose content the agent must never read, write or list.
async function sandboxed(root, candidate) {
  const target = await resolveProjectPathSafe(root, candidate);
  await assertNotHidden(root, target);
  return target;
}

async function listSandboxed(root, candidate) {
  const [files, dir] = [await listFiles(await sandboxed(root, candidate)), await hiddenDir(root)];
  return { files: files.map((file) => path.relative(root, file)).filter((rel) => !isHiddenPath(rel, dir)) };
}

// Releasing a gate finding (oracle:tamper, tier downgrade) is a human act: the
// agent cannot release its own finding through MCP (spec 005, RF-26).
function overrideFromAgent(root, args) {
  if (args.finding || args.issue) throw new Error('nano_log_override: liberar achado (issue/finding) é decisão humana; use nanoctl override add --issue <id> --finding <achado> "<motivo>"');
  return logOverride(root, args.note);
}

// Spec 007 C1: `nano_receipt { action: "evolve" }` presets `evolve` — the
// self-evolution scan, or the verdict of an issue's prediction with `issue`.
function receiptTool(root, args) {
  if (args.evolve) return args.issue ? evolveVerify(root, args) : evolveScan(root, args);
  if (args.memory === 'build') return memoryBuild(root);
  const { concise, ...rest } = args;
  const compact = concise && detailOf(args.detail) !== 'full';
  return receiptFlow(root, rest).then((result) => (compact && result?.summary?.receiptId ? conciseReceipt(result) : result));
}

async function generateCiFile(root, provider) {
  const file = renderCi(provider);
  await writeText(path.join(root, file.path), file.content);
  return file;
}

const str = (description) => ({ type: 'string', description });
const bool = (description) => ({ type: 'boolean', description });
const oneOf = (values, description) => ({ type: 'string', enum: values, description });
const detail = oneOf(DETAILS, 'concise (padrão) ou full.');
const issue = str('Id da issue.');

function schema(properties = {}, required = []) {
  return { type: 'object', properties, required };
}

const TOOLS = [
  { name: 'nano_init', description: 'Instancia o contrato operacional neutro em .nano/. Defaults: integrações locais e contexto agents; adapters específicos são opt-in.', inputSchema: schema({ dryRun: bool('Não escreve; só lista o que seria criado.'), scm: str('Adapter de change request; padrão local.'), ci: str('Adapter de CI; padrão local.'), type: str('Tipo do projeto para a decisão inicial de observabilidade.') }), run: (root, args) => initProject(root, { ...args, yes: true }) },
  { name: 'nano_scaffold', description: 'Cria a estrutura de referência do squad (Makefile, apps/, packages/, docs/, contracts/). Idempotente; ajuste ao stack depois.', inputSchema: schema(), run: (root) => scaffoldRepo(root) },
  { name: 'nano_install_hooks', description: 'Instala os hooks git pre-commit e pre-push que rodam os gates. Resolve o git dir real, funcionando também dentro de worktree.', inputSchema: schema(), run: (root) => installHooks(root) },
  { name: 'nano_create_baseline', description: 'Aceita a dívida técnica atual como baseline, unindo as assinaturas novas às já aceitas. União monotônica: recriar nunca descarta exceção anterior.', inputSchema: schema(), run: (root) => createBaseline(root) },
  { name: 'nano_generate_ci', description: 'Gera CI pelo adapter explicitamente escolhido; padrão local.', inputSchema: schema({ provider: str('Id do adapter; padrão local.') }), run: (root, args) => generateCiFile(root, args.provider ?? 'local') },
  { name: 'nano_inspect_project', description: 'Detecta stack, package manager, framework, git, docker e estado do diretório .nano. resources=true anexa a capacidade da máquina (sessões, subagents e comandos pesados que cabem).', inputSchema: schema({ resources: bool('Anexa capacidade medida e recomendações.') }), run: (root, args) => inspectProject(root, { resources: Boolean(args?.resources) }) },
  { name: 'nano_list_commands', description: 'Lista o catálogo versionado em .nano/commands.yml. Consulte antes de executar; não invente comandos.', inputSchema: schema(), run: (root) => listCommands(root) },
  { name: 'nano_doctor', description: 'Audita maturidade AI-First e devolve score, nível e lacunas comportamentais. Com checkUpdate=true consulta o registry e anexa o campo update (fora do score) avisando se há versão nova do kernel.', inputSchema: schema({ checkUpdate: bool('Consulta o registry e anexa update. Opt-in: sem isso não há rede.'), detail }), run: (root, args) => doctorFlow(root, args) },
  { name: 'nano_trace', description: 'Verifica rastreabilidade PRD→requisitos→milestones→issues→change requests. Zero-token e provider-neutral.', inputSchema: schema({ inputPath: str('trace-input.json relativo à raiz.'), write: bool('Grava TRACE.json e TRACE.md.') }), run: (root, args) => trace(root, { inputPath: args.inputPath, write: args.write !== false }) },
  { name: 'nano_start', description: 'Gate Definition-of-Ready: diz se a issue está pronta para começar (critérios, refinamento, label, milestone, requisito) e emite o protocolo do board — mover coluna, assinar e cumprir critérios. Rode antes de escrever código. O kernel não escreve no board; quem executa é você.', inputSchema: schema({ issueId: str('Id da issue no trace-input.'), inputPath: str('trace-input.json relativo à raiz.'), write: bool('Grava START.json e START.md.'), detail, tier: oneOf(TIERS, 'Faixa: subir é livre; rebaixar exige override humano.') }, ['issueId']), run: (root, args) => startFlow(root, args) },
  { name: 'nano_accept', description: 'Valida aceite no-bypass: estado, assignee, workflow, change request e critérios executáveis pelo catálogo.', inputSchema: schema({ issue, inputPath: str('trace-input.json relativo à raiz.'), write: bool('Grava ACCEPTANCE.json e ACCEPTANCE.md.'), runTests: bool('Roda os comandos dos critérios; padrão true.'), reason: str('Motivo do abort.'), criteria: str('Ids do abort, por vírgula.') }), run: (root, args) => acceptFlow(root, args) },
  { name: 'nano_detect_stacks', description: 'Detecção data-driven de stacks; detailed=true varre subdiretórios. Extensível via .nano/stacks.json.', inputSchema: schema({ detailed: bool('Varre subdiretórios de monorepo.') }), run: async (root, args) => (args.detailed ? detectStacksDetailed(root) : (await detectStacks(root)).map(({ id, priority, gates }) => ({ id, priority, gates }))) },
  { name: 'nano_bench', description: 'Gera BENCH.md com tarefas, rubrica e protocolo cego. O host é runner/juiz; o kernel não chama LLM.', inputSchema: schema({ stack: str('Filtra tasks por stack.'), write: bool('false = não grava BENCH.md.') }), run: (root, args) => bench(root, args) },
  { name: 'nano_watch_status', description: 'Retorna o último estado dos gates executados pelo watch.', inputSchema: schema(), run: (root) => watchStatus(root) },
  { name: 'nano_overview', description: 'Visão do legado (read-only; write=true grava OVERVIEW.md). deep=true anexa protocolo semântico para o host executar. graph consulta o grafo de imports: deps, dependents, impact (arquivo, arquivo#símbolo ou "diff"), map (mapa ranqueado com orçamento de tokens), symbols (arquivo) e callers (arquivo#símbolo).', inputSchema: schema({ deep: bool('Anexa protocolo de camada 2.'), write: bool('true = grava.'), detail, graph: { type: 'object', description: 'Consulta ao grafo.', properties: { query: { type: 'string', enum: ['deps', 'dependents', 'impact', 'map', 'symbols', 'callers'] }, target: str('Arquivo[#símbolo] ou "diff".'), depth: { type: 'integer', description: 'Padrão 5.' }, base: str('Ref base do diff.') }, required: ['query'] } }), run: (root, args) => (args.graph ? graphQuery(root, args.graph) : overviewFlow(root, args)) },
  { name: 'nano_assess', description: 'Mapeia gaps do legado e gera MIGRATION.md por severidade, com correções.', inputSchema: schema({ deep: bool('Anexa protocolo semântico.'), write: bool('false = não grava.') }), run: (root, args) => assess(root, args) },
  { name: 'nano_onboarding_score', description: 'Mede auto-suficiência de onboarding e cobertura de IDEs.', inputSchema: schema(), run: (root) => onboardingScore(root) },
  { name: 'nano_onboarding', description: 'Gera ONBOARDING.md do estado real do projeto.', inputSchema: schema({ write: bool('false = não grava.') }), run: (root, args) => onboardingGuide(root, args) },
  { name: 'nano_observability', description: 'Valida o contrato de observabilidade escolhido pelo projeto e, com run=true, executa somente o command_ref catalogado.', inputSchema: schema({ run: bool('Executa a verificação declarada no catálogo.') }), run: (root, args) => observability(root, { run: Boolean(args.run) }) },
  { name: 'nano_integrations', description: 'Valida os adapters opt-in declarados em .nano/integrations.yml e, com run=true, executa somente os command_ref catalogados das integrações habilitadas (opcionalmente filtradas por event).', inputSchema: schema({ run: bool('Executa os command_ref catalogados das integrações habilitadas.'), event: str('Filtra por evento do ciclo.') }), run: (root, args) => integrations(root, { run: Boolean(args.run), event: args.event }) },
  { name: 'nano_emit', description: 'Emite contexto portátil; adapters de host são usados somente quando selecionados.', inputSchema: schema({ ide: str('agents|codex|claude|cursor|copilot|windsurf|zed|jetbrains|all|auto'), dryRun: bool('Só mostra ações.') }), run: (root, args) => emit(root, { ide: args.ide, dryRun: args.dryRun }) },
  { name: 'nano_sync', description: 'Propaga evolução do kernel com merge 3-way. Dry-run por padrão.', inputSchema: schema({ apply: bool('Grava mudanças.'), force: bool('Sobrescreve customizações.') }), run: (root, args) => sync(root, { apply: args.apply, force: args.force }) },
  { name: 'nano_run_command', description: 'Executa um comando previamente cadastrado em .nano/commands.yml.', inputSchema: schema({ name: str('Nome do comando do catálogo.'), affected: bool('Só os testes afetados pelo diff.'), base: str('Ref base do diff.') }, ['name']), run: async (root, args) => truncateOutputs(await runCatalogCommand(root, args.name, args)) },
  { name: 'nano_run_check', description: 'Roda capabilities determinísticas e gates do projeto. affected=true roda só os testes que alcançam o diff (atalho de desenvolvimento; não prova conclusão).', inputSchema: schema({ skipProjectCommands: bool('Não executa comandos do projeto.'), role: str('Papel para checagem de escopo.'), inputPath: str('trace-input.json relativo à raiz.'), detail, issue, ciRound: bool('Conta como rodada de CI (cap ci_rounds).'), affected: bool('Só os testes afetados pelo diff.'), base: str('Ref base do diff.') }), run: (root, args) => (args.integrate ? integrateFlow(root, args) : checkFlow(root, args)) },
  { name: 'nano_generate_receipt', description: 'Gera receipt portátil com doctor, trace, accept, gates e evidências. decisions alimenta a memória do repositório; memory="build" só atualiza .nano/memory a partir dos receipts.', inputSchema: schema({ skipProjectCommands: bool('Não executa comandos do projeto.'), role: str('Papel executor.'), inputPath: str('trace-input.json relativo à raiz.'), issue, usageFrom: str('Transcript JSONL do host, relativo à raiz.'), stats: bool('Custo, tokens e turnos por tarefa aceita (mediana e p90).'), by: oneOf(['tier', 'model'], 'Agrupamento do stats.'), since: str('Data ISO mínima do stats.'), decisions: { type: 'array', items: { type: 'object', properties: { what: str('Decisão.'), why: str('Motivo.'), files: { type: 'array', items: { type: 'string' } } } }, description: 'Decisões do agente (para agent-decisions.md).' }, migrate: bool('Pastas de receipt viram receipts.jsonl.'), memory: oneOf(['build'], 'build = destila a memória do repositório.'), detail }), run: receiptTool },
  { name: 'nano_rank_candidates', description: 'Gera-N-filtra: dado N worktrees candidatos, roda o oráculo em cada e devolve o ranking (passa antes de falha, depois maior força de oráculo). O host gera as tentativas e adota o vencedor; o kernel só julga, sem LLM.', inputSchema: schema({ candidates: { type: 'array', items: { type: 'string' }, description: 'Caminhos de worktrees candidatos, relativos à raiz.' }, skipProjectCommands: bool('Não executa comandos do projeto em cada candidato.'), role: str('Papel para checagem de escopo.'), issue }, ['candidates']), run: (root, args) => rankFlow(root, args) },
  { name: 'nano_create_spec', description: 'Cria spec SDD com oito artefatos, incluindo um execution-plan vivo.', inputSchema: schema({ name: str('Nome da feature.') }, ['name']), run: (root, args) => createSpec(root, args.name) },
  { name: 'nano_list_specs', description: 'Lista os IDs das specs SDD existentes em specs/. Use para descobrir a spec a vincular em um work item ou para checar se a feature já foi especificada.', inputSchema: schema(), run: (root) => listSpecs(root) },
  { name: 'nano_create_adr', description: 'Registra decisão arquitetural em ADR.', inputSchema: schema({ title: str('Título da decisão.') }, ['title']), run: (root, args) => createAdr(root, args.title) },
  { name: 'nano_create_worktree', description: 'Cria e bloqueia uma worktree com branch padronizada; separa checkout, índice e HEAD, mas não serviços ou recursos externos.', inputSchema: schema({ type: str('feat|fix|chore|hotfix'), id: str('Id da issue.'), title: str('Título curto.') }, ['type', 'id', 'title']), run: (root, args) => createWorktree(root, args.type, args.id, args.title) },
  { name: 'nano_create_work_item', description: 'Cria work item rastreável ligado a spec e milestone.', inputSchema: schema({ title: str('Título.'), spec: str('Spec.'), milestone: str('Milestone.'), body: str('Descrição.'), tier: oneOf(TIERS, 'Faixa de cerimônia.') }, ['title']), run: (root, args) => createWorkItem(root, args.title, { spec: args.spec, milestone: args.milestone, body: args.body, tier: validTier(args.tier) ?? undefined }) },
  { name: 'nano_decompose_work_item', description: 'Decompõe work item em contrato, testes, implementação, integração, docs e receipt.', inputSchema: schema({ title: str('Título ou id.'), spec: str('Spec herdada.') }, ['title']), run: (root, args) => decomposeWorkItem(root, args.title ?? args.id, { spec: args.spec }) },
  { name: 'nano_create_milestone', description: 'Cria um milestone numerado (M1, M2...) em .nano/milestones/ já com o Definition of Done. Use para agrupar work items sob uma entrega maior.', inputSchema: schema({ title: str('Título.') }, ['title']), run: (root, args) => createMilestone(root, args.title) },
  { name: 'nano_create_brief', description: 'Cria o Project Brief em docs/product/brief.md, o documento de visão do produto. Não sobrescreve um brief existente.', inputSchema: schema({ title: str('Título do projeto.') }), run: (root, args) => createBrief(root, args.title) },
  { name: 'nano_add_decision', description: 'Registra uma decisão operacional datada no docs/decision-log.md. Use para decisões do dia a dia; decisão de arquitetura relevante vai em ADR via nano_create_adr.', inputSchema: schema({ text: str('Decisão.') }, ['text']), run: (root, args) => appendDecision(root, args.text) },
  { name: 'nano_check_scope', description: 'Valida arquivos alterados contra escopo do papel.', inputSchema: schema({ role: str('Papel em .nano/agents.'), base: str('Ref base.') }, ['role']), run: (root, args) => checkScope(root, args.role, args.base) },
  { name: 'nano_review_change_request', description: 'Avança estado de review de change request local.', inputSchema: schema({ id: str('Id.'), state: str('Estado.'), note: str('Nota.') }, ['id', 'state']), run: (root, args) => reviewChangeRequest(root, args.id, args.state, args.note) },
  { name: 'nano_create_change_request', description: 'Cria change request no SCM escolhido por --provider ou opt-in do usuário (idempotente); senão, local.', inputSchema: schema({ title: str('Título.'), from: str('Branch origem.'), to: str('Branch destino.'), provider: str('Adapter; padrão local.'), body: str('Descrição.') }, ['title', 'from', 'to']), run: (root, args) => createChangeRequest(root, args.provider, args, { fromAgent: true }) },
  { name: 'nano_scm_status', description: 'Lê o SCM remoto (habilitado por credencial): PRs da branch/issue, CI da head e review. Sem credencial devolve hint.', inputSchema: schema(), run: (root, args) => scmStatus(root, args) },
  { name: 'nano_log_override', description: 'Registra correção humana pós-receipt para backtest de confiança.', inputSchema: schema({ note: str('Correção realizada.') }, ['note']), run: (root, args) => overrideFromAgent(root, args) },
  { name: 'nano_read_file', description: 'Lê arquivo UTF-8 dentro da raiz do projeto. Traversal e symlink escape são bloqueados.', inputSchema: schema({ path: str('Caminho relativo ao projeto.') }, ['path']), run: async (root, args) => ({ content: await readText(await sandboxed(root, args.path)) }) },
  { name: 'nano_write_file', description: 'Escreve arquivo dentro da raiz do projeto. Traversal e symlink escape são bloqueados.', inputSchema: schema({ path: str('Caminho relativo ao projeto.'), content: str('Conteúdo completo.') }, ['path']), run: async (root, args) => writeText(await sandboxed(root, args.path), args.content ?? '').then(() => ({ ok: true })) },
  { name: 'nano_list_files', description: 'Lista arquivos confinados à raiz física do projeto.', inputSchema: schema({ root: str('Subdiretório relativo; padrão raiz.') }), run: (root, args) => listSandboxed(root, args.root ?? '.') }
];

export function legacyToolList() {
  return TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

const byName = (name) => TOOLS.find((item) => item.name === name);

// First sentence only: the enum already says which action a field serves.
function shortProps(properties = {}) {
  return Object.fromEntries(Object.entries(properties).map(([key, value]) => {
    const text = String(value.description ?? '');
    const first = text.split(/(?<=\.)\s/)[0];
    return [key, { ...value, description: first.length > 80 ? `${first.slice(0, 79)}…` : first }];
  }));
}

// Union of the legacy schemas behind one consolidated tool: same names, first
// description wins, nothing required beyond the action (each action checks its
// own required arguments when called).
function surfaceSchema(surface, offered) {
  const actions = Object.entries(surface.actions).filter(([, legacy]) => offered(legacy)).map(([action]) => action);
  const properties = {};
  for (const action of actions) Object.assign(properties, { ...shortProps(byName(surface.actions[action]).inputSchema.properties), ...properties });
  if (surface.param) properties[surface.param] = { type: 'string', enum: actions, description: surface.default ? `Padrão: ${surface.default}.` : 'Obrigatório.' };
  return { type: 'object', properties, required: surface.param && !surface.default ? [surface.param] : [] };
}

// tools/list: the eight consolidated tools. `offered` trims the enum to the
// actions of the installed edition.
export function toolList(offered = () => true) {
  return SURFACE.filter((surface) => Object.values(surface.actions).some(offered))
    .map((surface) => ({ name: surface.name, description: surface.description, inputSchema: surfaceSchema(surface, offered) }));
}

const canonicalName = (name) => (typeof name === 'string' ? name.replace(/^nano\./, 'nano_') : name);

// Legacy tool that actually runs a call (consolidated or alias).
export function resolveCall(name, args = {}) {
  const canonical = canonicalName(name);
  return resolveSurfaceCall(canonical, args) ?? { legacy: canonical, args };
}

function withSurfaceNext(result) {
  return Array.isArray(result?.next) ? { ...result, next: result.next.map(surfaceStep) } : result;
}

export async function callTool(root, name, args = {}) {
  const call = resolveCall(name, args ?? {});
  const tool = byName(call.legacy);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  const missing = (tool.inputSchema.required ?? []).filter((key) => call.args[key] === undefined);
  if (missing.length) throw new Error(`${name}: argumentos obrigatórios ausentes: ${missing.join(', ')}`);
  return withSurfaceNext(await tool.run(root, call.args));
}
