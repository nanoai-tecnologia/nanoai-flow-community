import { renderCi } from './ci.js';
import { ADR_TEMPLATE } from './adr.js';
import { specFiles } from './specs.js';
import { DEFAULT_RULES } from './emitters.js';
import { renderIndex } from './memory.js';

// Empty memory index, so the pointer in the emitted rules never dangles.
const MEMORY_INDEX = renderIndex([]);
import {
  agentRoles,
  codeownersTemplate,
  contractsOpenapiReadme,
  contractsSchemasReadme,
  gitignoreTemplate,
  prTemplate,
  workflowMd,
  squadDod
} from './squad-templates.js';
import { catalogYaml } from './catalog-template.js';
import { CEREMONY_TEMPLATE } from './ceremony.js';
import {
  architecturePolicy,
  permissionsTemplate,
  projectTemplate,
  qualityPolicy,
  securityPolicy,
  neutralityTemplate,
  observabilityTemplate,
  observabilityRunbook
} from './templates.js';

const AGENTS_MD = '# Agent Instructions\n\nUse o Nano Flow MCP. Não invente comandos. Rode `nano_check` e gere receipt (`nano_receipt`) antes de concluir. Quando houver trace-input, `trace` e `accept` são gates de entrega.\n';
const MCP_JSON = JSON.stringify({ mcpServers: { 'nano-flow': { command: 'nanoctl', args: ['mcp'] } } }, null, 2) + '\n';
const FEATURE_RUNBOOK = 'name: Implementar feature com TDD\nsteps:\n  - inspect_project\n  - create_test\n  - implement\n  - run_check\n  - generate_receipt\n';
const FIX_CI_RUNBOOK = 'name: Corrigir CI\nsteps:\n  - read_pipeline_logs\n  - make_minimal_patch\n  - run_check\n  - generate_receipt\n';
const PROJECT_SKILL = `---
name: nano-project-workflow
description: Opera mudanças de código pelo fluxo SDD do Nano Flow. Use ao implementar, corrigir ou revisar trabalho rastreado por issue neste repositório.
---

# Fluxo do projeto

1. Inspecione o projeto e consulte o catálogo; não invente comandos.
2. Vincule a mudança a spec e issue com critérios verificáveis.
3. Para trabalho complexo, mantenha o ExecPlan da spec conforme \`.agent/PLANS.md\`.
4. Rode \`nano_start\` antes de escrever código.
5. Em trabalho paralelo, use uma issue, branch e worktree por responsabilidade.
6. Implemente dentro do escopo do papel e valide com \`nano_check\`; siga \`next\` e o \`fix\` de cada falha.
7. Rode \`nano_accept\` e \`nano_receipt\` antes de concluir.

Worktree separa checkout, índice e HEAD. Não isola portas, bancos, containers, credenciais, refs Git ou conflitos futuros de merge.
`;
const PLANS_MD = `# Planos de execução (ExecPlans)

Use um ExecPlan em mudanças complexas, longas, ambíguas ou com múltiplos marcos. A instância vive em \`specs/NNN-slug/execution-plan.md\`.

## Contrato

- O plano é autocontido: um novo executor consegue continuar apenas pelo checkout e pelo arquivo.
- O plano é vivo: atualize Progresso, Descobertas, Decisões e Resultado a cada parada relevante.
- Descreva propósito observável, arquivos/interfaces, sequência de marcos e validação esperada.
- Registre decisões e surpresas com evidência concreta.
- Entregue comportamento demonstrável, não apenas alterações de código.
- Não apague histórico útil; marque itens concluídos e explique mudanças de direção.
`;
const UMBRELLA_MD = `# Coordenação umbrella com worktrees

Umbrella é o plano de coordenação: uma raiz acompanha várias worktrees, cada uma ligada a uma issue, branch e responsabilidade. A worktree é o mecanismo de checkout; não é um sandbox completo.

## O que fica isolado

- diretório de trabalho e arquivos não commitados;
- índice/staging;
- \`HEAD\` e branch atualmente checkoutada;
- dependências instaladas dentro da própria worktree, quando não são ligadas externamente.

## O que continua compartilhado

- banco de objetos, refs/branches e configuração Git comum;
- hooks Git instalados no common dir;
- conflitos que só aparecem ao integrar branches;
- portas, bancos, containers, filas, caches, credenciais e serviços externos;
- arquivos fora das worktrees ou dependências ligadas por junction/symlink.

## Protocolo seguro

1. Uma issue + uma branch + uma worktree + uma responsabilidade por executor.
2. Defina paths permitidos/proibidos no work item ou papel e rode o check com \`role\`.
3. Dê nomes/portas/bancos distintos aos runtimes paralelos.
4. Sincronize com a base antes do review e resolva conflitos na branch dona da mudança.
5. Integre por change request; merge e deploy continuam humanos.

Worktrees evitam que um executor sobrescreva o checkout não commitado do outro. Elas não impedem duas branches de editar a mesma linha nem substituem isolamento de processo, container ou infraestrutura.
`;
const TRACE_INPUT_EXAMPLE = JSON.stringify({
  schemaVersion: '1.0',
  provider: 'local',
  repository: { name: 'meu-projeto' },
  baseSha: null,
  headSha: null,
  requirements: [{ id: 'REQ-1', text: 'Descreva o requisito' }],
  milestones: [{ id: 'M1', title: 'MVP', state: 'open', issueIds: ['1'] }],
  issues: [{
    id: '1',
    title: 'Implementar requisito',
    state: 'open',
    column: 'Planning',
    milestone: 'M1',
    requirementIds: ['REQ-1'],
    labels: ['type:feature'],
    assignees: [],
    columnHistory: ['Planning'],
    changeRequests: [],
    acceptanceCriteria: [{ id: 'CA-1', text: 'Critério verificável', checked: false, testCommandRef: 'test' }]
  }],
  workflow: {
    sequence: ['Planning', 'Doing', 'Review', 'Done'],
    requiredLabels: ['type:feature'],
    doingStates: ['doing'],
    doneStates: ['done', 'closed', 'merged'],
    branchPattern: '^(feat|fix|chore|hotfix|release)/'
  }
}, null, 2) + '\n';

function nanoFiles(input, stack, ciPath) {
  return [
    ['.nano/project.yml', projectTemplate(input, ciPath)],
    ['.nano/commands.yml', catalogYaml(input.packageManager, stack)],
    ['.nano/permissions.yml', permissionsTemplate],
    ['.nano/policies/quality.yml', qualityPolicy],
    ['.nano/policies/security.yml', securityPolicy],
    ['.nano/policies/architecture.yml', architecturePolicy],
    ['.nano/policies/ceremony.yml', CEREMONY_TEMPLATE],
    ['.nano/neutrality.yml', neutralityTemplate],
    ['.nano/observability.yml', observabilityTemplate(input)],
    ['.nano/runbooks/feature-tdd.yml', FEATURE_RUNBOOK],
    ['.nano/runbooks/fix-ci.yml', FIX_CI_RUNBOOK],
    ['.nano/model/rules.md', DEFAULT_RULES],
    ['.nano/model/skills/nano-project-workflow/SKILL.md', PROJECT_SKILL],
    ['.nano/memory/index.md', MEMORY_INDEX],
    ['.nano/trace-input.example.json', TRACE_INPUT_EXAMPLE],
    ['docs/operations/observability.md', observabilityRunbook]
  ];
}

function agentFiles() {
  const files = [['AGENTS.md', AGENTS_MD], ['.mcp.json', MCP_JSON]];
  for (const [name, content] of Object.entries(agentRoles)) files.push([`.nano/agents/${name}`, content]);
  return files;
}

function squadFiles() {
  const files = [
    ['.nano/change-request-template.md', prTemplate],
    ['.nano/CODEOWNERS', codeownersTemplate],
    ['docs/adr/0000-template.md', ADR_TEMPLATE],
    ['.agent/PLANS.md', PLANS_MD],
    ['docs/ai-first/umbrella-worktrees.md', UMBRELLA_MD],
    ['.gitignore', gitignoreTemplate],
    ['contracts/openapi/README.md', contractsOpenapiReadme],
    ['contracts/schemas/README.md', contractsSchemasReadme],
    ['squad/workflow.md', workflowMd],
    ['squad/dod.md', squadDod]
  ];
  for (const [name, content] of Object.entries(specFiles('template'))) files.push([`specs/000-template/${name}`, content]);
  return files;
}

export function buildManifest(input, stack = null) {
  const ci = renderCi(input.ci);
  return [...nanoFiles(input, stack, ci.path), ...agentFiles(), ...squadFiles(), [ci.path, ci.content]]
    .map(([file, content]) => ({ file, content }));
}
