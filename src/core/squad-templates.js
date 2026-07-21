export const prTemplate = '## Issue\n\n- Closes #\n- Spec: specs/\n\n## O que foi feito\n\n## Como testar\n\n## DoD\n\n- [ ] Lint passou\n- [ ] Testes passaram\n- [ ] Trace/accept passaram quando configurados\n- [ ] Contratos atualizados quando aplicável\n- [ ] `nanoctl check` passou\n- [ ] Receipt gerado\n';

export const codeownersTemplate = '# Áreas críticas exigem revisão humana. Ajuste os identificadores ao adapter de revisão do projeto.\n* @time-core\n.nano/ @tech-lead\ncontracts/ @tech-lead\ndocs/adr/ @tech-lead\n';

export const gitignoreTemplate = 'node_modules/\n.worktrees/\n.env\n.nano/receipts/\n';

export const workflowMd = '# Workflow do squad\n\nIdeia → Brief → Spec/ExecPlan → ADR → Milestone → Issue → Branch/Worktree → Change Request → Review → CI → QA → Trace → Accept → Receipt → Merge humano → Release\n\nEm paralelo, cada executor recebe uma issue, branch, worktree e responsabilidade. A worktree separa checkout, índice e HEAD; portas, bancos, containers, filas e credenciais precisam de coordenação própria.\n';

export const squadDod = '# Definition of Done padrão\n\n- [ ] Lint e typecheck passaram\n- [ ] Testes passaram\n- [ ] `nano_trace` e `nano_accept` passaram quando configurados\n- [ ] Contratos atualizados quando aplicável\n- [ ] `nano_run_check` passou\n- [ ] Receipt portátil gerado\n- [ ] Change request aprovado e vinculado à issue\n';

export const contractsOpenapiReadme = '# Contratos OpenAPI\n\nColoque aqui os contratos estruturais (ex.: openapi.yml). O `nanoctl check` valida sintaxe e presença dos campos `openapi` e `paths`.\n';

export const contractsSchemasReadme = '# JSON Schemas\n\nColoque aqui schemas versionados de payloads e eventos. O `nanoctl check` valida que cada `.json` é JSON válido.\n';

const agentRole = (role, description, allowed, forbidden, cannot) =>
  `role: ${role}\ndescription: ${description}\nallowed_paths:\n${allowed.map((p) => `  - ${p}`).join('\n')}\nforbidden_paths:\n${forbidden.map((p) => `  - ${p}`).join('\n')}\ncannot:\n${cannot.map((c) => `  - ${c}`).join('\n')}\n`;

export const agentRoles = {
  'dev-backend.yml': agentRole('dev-backend', 'APIs, serviços, regras de negócio e testes backend.', ['apps/api/**', 'packages/**', 'tests/**'], ['apps/web/**', '.nano/ci/**'], ['alterar UI', 'deploy sem issue']),
  'dev-frontend.yml': agentRole('dev-frontend', 'Telas, componentes, UX e consumo de contratos.', ['apps/web/**', 'packages/ui/**', 'tests/**'], ['apps/api/**', '.nano/ci/**'], ['inventar endpoint', 'alterar banco']),
  'integration-qa.yml': agentRole('integration-qa', 'Conecta módulos, testa E2E, CI, Docker e staging.', ['tests/**', 'tools/**', 'docker-compose.yml'], ['apps/**'], ['criar feature nova sem issue']),
  'reviewer.yml': agentRole('reviewer', 'Revisa código, convenções, segurança e aderência ao escopo.', ['**'], ['.nano/permissions.yml'], ['corrigir diretamente', 'fazer merge']),
  'security.yml': agentRole('security', 'Valida secrets, permissões, dependências e riscos.', ['**'], ['.nano/permissions.yml'], ['aprovar produção sozinho'])
};
