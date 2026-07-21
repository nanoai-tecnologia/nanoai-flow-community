# Instruções AI-First

Este projeto usa **Nano Flow**. O contrato operacional vive em `.nano/` e as ferramentas MCP `nano_*` (server `nano-flow`) são o caminho oficial para operar o projeto.

> Fonte única: este texto vem de `.nano/model/rules.md`. Edite lá e rode `nanoctl emit` para propagar a todos os IDEs sem drift.

## Regras obrigatórias

1. **Nunca invente comandos de build/test/lint.** Consulte o catálogo com `nano_list_commands` e execute via `nano_run_command`.
2. **Toda alteração de código termina com validação.** Rode `nano_run_check`; check falhando = tarefa não concluída.
3. **Antes de escrever código, rode o gate de entrada.** Use `nano_start` com o id da issue.
4. **Toda tarefa concluída gera evidência.** Rode `nano_generate_receipt`.
5. **Respeite `.nano/policies/` e `.nano/permissions.yml`.**
6. **Merge/deploy em produção é humano.**
7. **Trabalho paralelo exige coordenação umbrella.** Worktree não isola runtime ou serviços.
8. **Integrações pertencem ao projeto.** Nunca presuma fornecedor.

## Fluxo padrão (SDD)

`nano_trace` → `nano_start` → implementação → `nano_run_check` → `nano_accept` → `nano_generate_receipt`.
