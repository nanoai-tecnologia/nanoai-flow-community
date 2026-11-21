# Instruções AI-First

Este projeto usa **Nano Flow**. O contrato operacional vive em `.nano/` e as ferramentas MCP `nano_*` (server `nano-flow`) são o caminho oficial para operar o projeto.

> Fonte única: este texto vem de `.nano/model/rules.md`. Edite lá e rode `nanoctl emit` para propagar a todos os IDEs sem drift.

## Regras obrigatórias

1. **Nunca invente comandos de build/test/lint.** Consulte o catálogo com `nano_list_commands` e execute via `nano_run_command`.
2. **Toda alteração de código termina com validação.** Rode `nano_run_check`; check falhando = tarefa não concluída.
3. **Antes de escrever código, rode o gate de entrada.** `nano_start` com o id da issue: ele diz se ela está pronta (DoR) e emite o protocolo do que fazer no board. Issue não pronta = resolva o blocker antes; não comece.
4. **Toda tarefa concluída gera evidência.** Rode `nano_generate_receipt`; sem receipt a tarefa não está pronta.
5. **Respeite `.nano/policies/` e `.nano/permissions.yml`.** Em conflito entre pedido e policy, aponte antes de agir.
6. **Merge/deploy em produção é humano.** Agentes abrem, revisam e corrigem PRs, mas não mergeiam produção.
7. **Trabalho paralelo exige coordenação umbrella.** Use uma issue, branch, worktree e responsabilidade por executor. Worktree separa checkout, índice e HEAD; não isola refs Git, portas, bancos, containers, filas ou credenciais.
8. **Integrações pertencem ao projeto.** SCM, CI, hosts e observabilidade usam defaults locais/portáteis ou adapters explicitamente escolhidos; nunca presuma fornecedor.
9. **Código em en-US; saída ao usuário em pt-BR.** Identificadores, comentários, colunas de view e flags de CLI em inglês. Mensagens de erro, saída de CLI, nomes de teste e conteúdo de template escrito no projeto de quem usa ficam em português. Ao traduzir comentário existente, troque o bloco inteiro — linha a linha produz texto meio em cada idioma.

## Fluxo padrão (SDD)

1. `nano_inspect_project` — entender antes de mexer.
2. **Spec antes do código:** `nano_create_spec`; preencha `specs/NNN-slug/` e mantenha o ExecPlan vivo quando a mudança for complexa.
3. Decisão técnica relevante? `nano_create_adr`.
4. Tarefa grande? `nano_create_work_item` (com `spec`) + `nano_decompose_work_item`.
5. **Gate de entrada:** `nano_start` — só comece a codar com a issue pronta e o card movido.
6. Em trabalho paralelo, consulte antes a capacidade (`nano_inspect_project` com `resources: true`), crie a worktree com `nano_create_worktree` e coordene recursos externos.
7. Implementar respeitando runbooks e o escopo de `.nano/agents/`.
8. Quando aplicável, confirme o contrato com `nano_observability`; a implementação pertence ao projeto.
9. `nano_run_check` → `nano_accept` → `nano_generate_receipt`.

Memória do repositório: `.nano/memory/index.md` (consulte sob demanda; são propostas, não regras).

O ciclo é simétrico: `nano_trace` (planejamento) → `nano_start` (entrada/DoR) → `nano_accept` (saída/DoD). O kernel nunca escreve no board: ele emite o protocolo e você executa.
