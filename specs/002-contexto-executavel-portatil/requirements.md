# Requisitos — contexto-executavel-portatil

## Funcionais

- RF-1: Ler skills legadas `.nano/model/skills/*.md` e skills estruturadas `.nano/model/skills/<nome>/SKILL.md`.
- RF-2: Emitir skills estruturadas para `.agents/skills/<nome>/` e `.claude/skills/<nome>/`, incluindo arquivos auxiliares.
- RF-3: Validar nome e frontmatter mínimo da skill antes de materializá-la.
- RF-4: Emitir `AGENTS.md` local para cada sub-stack detectada, além do `CLAUDE.md` existente.
- RF-5: Gerar `.agent/PLANS.md` e `execution-plan.md` nas novas specs.
- RF-6: Gerar `.codex/hooks.json` sem sobrescrever customização existente.
- RF-7: Medir no Doctor a presença do contrato de ExecPlan e de skills portáveis.
- RF-8: Gerar documentação umbrella que separe isolamento por checkout de recursos compartilhados.
- RF-9: `nano_create_worktree` deve expor garantias reais e criar worktree protegida contra prune acidental durante o trabalho.

## Não funcionais

- NF-1: Operação determinística, zero-token e sem rede.
- NF-2: Caminhos de skills confinados à raiz física do projeto.
- NF-3: `init`, `sync` e `emit` permanecem idempotentes.
- NF-4: Compatibilidade retroativa com skills Markdown planas.
- NF-5: Coordenação paralela não pode alegar exclusão mútua de arquivos ou recursos externos que o Git não fornece.

## Regras de negócio

- A fonte de verdade continua em `.nano/model/`; diretórios de hosts são projeções.
- Arquivos de configuração de hooks são create-only.
- Regras críticas permanecem curtas no contexto inicial; detalhes vão para skills e planos por progressive disclosure.
- Uma skill inválida não deve ser emitida silenciosamente como contrato válido.
- Um executor usa uma issue, uma branch e uma worktree; sobreposição de escopo é evitada pelo planejamento/review e detectada no merge, não por lock de arquivo.
