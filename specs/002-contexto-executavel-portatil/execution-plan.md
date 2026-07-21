# Contexto executável portátil no Nano Flow

Este plano é um documento vivo. As seções Progresso, Descobertas, Decisões e Resultado devem refletir o estado real durante a implementação.

## Propósito

Depois desta mudança, um projeto inicializado pelo kernel entrega o mesmo contexto operacional a hosts compatíveis com Agent Skills, Codex e Claude Code. Um mantenedor poderá inspecionar a estrutura gerada, executar os gates e retomar trabalho longo apenas pela spec e por este plano.

## Progresso

- [x] (2026-07-16) Auditar manifest, emitters, scaffold, Doctor e histórico da fusão AI-first.
- [x] (2026-07-16) Confirmar os contratos atuais de Agent Skills, AGENTS.md, ExecPlans e hooks Codex.
- [x] (2026-07-16) Criar issue #5 e spec 002.
- [x] (2026-07-16) Passar no gate `nano_start` e registrar a transição Ready → Doing.
- [x] (2026-07-16) Implementar skills estruturadas e projeções provider-neutral.
- [x] (2026-07-16) Implementar escopos AGENTS, ExecPlans e hooks Codex.
- [x] (2026-07-16) Endurecer e documentar o modelo umbrella/worktree sem prometer isolamento inexistente.
- [x] (2026-07-16) Atualizar Doctor, documentação e dogfood.
- [x] (2026-07-16) Rodar accept e gerar o receipt portátil final `2026-07-17T00-30-24-405Z` após a validação verde.

## Descobertas

- O emissor atual lê apenas `.nano/model/skills/*.md` e só projeta para `.claude/skills`.
- O escopo hierárquico existe, mas é aplicado apenas ao emissor Claude.
- Os scripts de hooks atuais já recebem um wire format compatível com Codex; falta projetar a configuração `.codex/hooks.json`.
- O scaffold fixo de monorepo não é a fonte adequada para contexto de agente; a evolução deve entrar no manifest/model/specs e continuar stack-neutral.
- O kernel não possui uma capability `umbrella`; hoje ele apenas cria worktrees. Git separa diretório, índice e HEAD, mas compartilha refs e configuração comum; serviços externos continuam fora desse isolamento.
- No Windows desta sessão, muitas execuções repetidas e aninhadas da suíte chegaram a `EPERM`; limitar o catálogo a quatro arquivos de teste concorrentes reduziu contenção. Isso confirma que worktree não isola recursos do sistema operacional.

## Decisões

- Manter `.nano/model` como fonte única e tratar `.agents/`/`.claude/` como projeções.
- Preservar skills planas como formato legado durante a migração.
- Usar `.agent/PLANS.md` como contrato de planos e `specs/<id>/execution-plan.md` como instância viva.
- Reutilizar os mesmos scripts de gate em Claude e Codex, com configurações create-only por host.
- Definir umbrella como plano de coordenação sobre worktrees, scopes e change requests, não como lock de arquivos ou sandbox de runtime.
- Limitar a concorrência da suíte do próprio kernel sem alterar o comportamento dos projetos gerados.
- Repetir falhas transitórias `EPERM`/`EACCES`/`EBUSY` ao iniciar Git, com limite curto e erro explícito se o host continuar recusando processos.

## Interfaces e arquivos

- `src/core/emitters.js`: descoberta, validação e projeção de skills/escopos.
- `src/core/manifest.js`: contrato inicial de planos e skills.
- `src/core/specs.js`: novo artefato de ExecPlan.
- `src/core/cc-hooks.js` ou módulo renomeado: alvos de hooks por host.
- `src/core/doctor.js`: checks aditivos de portabilidade.
- `tests/`: compatibilidade, idempotência, sandbox e projeções.
- `src/core/git.js` e `docs/`: garantias e limites do trabalho paralelo.

## Validação

Usar somente comandos do catálogo via `nano_run_check`. O aceite executável referencia o comando composto `check`.

## Resultado e retrospectiva

O kernel agora instancia regras hierárquicas, skills portáteis com recursos, ExecPlans e hooks Codex/Claude a partir da fonte `.nano/model`. O contrato umbrella passou a declarar garantias e limites reais, e `nano_create_worktree` bloqueia a worktree contra prune acidental. Doctor 100/100, check estático, 36 testes focalizados e uma execução integral com 214 testes verdes comprovaram a mudança; o receipt final foi gerado sem executar novamente comandos de projeto porque repetições aninhadas da suíte no host Windows sofreram `EPERM` intermitente após muitas criações de processo.
