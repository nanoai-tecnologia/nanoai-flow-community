export const prTemplate = '## Issue\n\n- Closes #\n- Spec: specs/\n\n## O que foi feito\n\n## Como testar\n\n## DoD\n\n- [ ] Lint passou\n- [ ] Testes passaram\n- [ ] Trace/accept passaram quando configurados\n- [ ] Contratos atualizados quando aplicável\n- [ ] `nanoctl check` passou\n- [ ] Receipt gerado\n';

export const codeownersTemplate = '# Áreas críticas exigem revisão humana. Ajuste os identificadores ao adapter de revisão do projeto.\n* @time-core\n.nano/ @tech-lead\ncontracts/ @tech-lead\ndocs/adr/ @tech-lead\n';

export const gitignoreTemplate = 'node_modules/\n.worktrees/\n.env\n.nano/receipts/\n.nano/state/\n.nano/usage.json\n.nano/cache/\n';

export const workflowMd = '# Workflow do squad\n\nIdeia → Brief → Spec/ExecPlan → ADR → Milestone → Issue → Branch/Worktree → Change Request → Review → CI → QA → Trace → Accept → Receipt → Merge humano → Release\n\nEm paralelo, cada executor recebe uma issue, branch, worktree e responsabilidade. A worktree separa checkout, índice e HEAD; portas, bancos, containers, filas e credenciais precisam de coordenação própria.\n';

export const squadDod = '# Definition of Done padrão\n\n- [ ] Lint e typecheck passaram\n- [ ] Testes passaram\n- [ ] `nano_inspect` (`trace`) e `nano_accept` passaram quando configurados\n- [ ] Contratos atualizados quando aplicável\n- [ ] `nano_check` passou\n- [ ] Receipt portátil gerado\n- [ ] Change request aprovado e vinculado à issue\n';

export const contractsOpenapiReadme = '# Contratos OpenAPI\n\nColoque aqui os contratos estruturais (ex.: openapi.yml). O `nanoctl check` valida sintaxe e presença dos campos `openapi` e `paths`.\n';

export const contractsSchemasReadme = '# JSON Schemas\n\nColoque aqui schemas versionados de payloads e eventos. O `nanoctl check` valida que cada `.json` é JSON válido.\n';

const agentRole = (role, description, allowed, forbidden, cannot) =>
  `role: ${role}\ndescription: ${description}\nallowed_paths:\n${allowed.map((p) => `  - ${p}`).join('\n')}\nforbidden_paths:\n${forbidden.map((p) => `  - ${p}`).join('\n')}\ncannot:\n${cannot.map((c) => `  - ${c}`).join('\n')}\n`;

// Community installs ONE generic role (ADR 0008 §4). The specialized roles
// (dev-backend, dev-frontend, integration-qa, reviewer, security) are
// Enterprise overlay content — the scope engine (scope.js) stays in the core
// and reads whatever role is present in .nano/agents/.
export const agentRoles = {
  'developer.yml': agentRole('developer', 'Desenvolve, testa e valida a mudança de ponta a ponta dentro do fluxo SDD.', ['**'], ['.nano/permissions.yml', '.nano/policies/**'], ['fazer merge em produção', 'enfraquecer guardrails'])
};
