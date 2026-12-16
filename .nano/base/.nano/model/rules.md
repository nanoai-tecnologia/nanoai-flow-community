# Instruções AI-First

Este projeto usa **Nano Flow**. O contrato operacional vive em `.nano/` e as ferramentas MCP `nano_*` (server `nano-flow`) são o caminho oficial para operar o projeto.

> Fonte única: este texto vem de `.nano/model/rules.md`. Edite lá e rode `nanoctl emit` para propagar a todos os IDEs sem drift.

## Regras obrigatórias

1. **Nunca invente comandos de build/test/lint.** Consulte o catálogo com `nano_inspect` (`commands`) e execute via `nano_check` (`command`).
2. **Toda alteração de código termina com validação.** Rode `nano_check`; check falhando = tarefa não concluída.
3. **Antes de escrever código, rode o gate de entrada.** Use `nano_start` com o id da issue.
4. **Toda tarefa concluída gera evidência.** Rode `nano_receipt`.
5. **Respeite `.nano/policies/` e `.nano/permissions.yml`.**
6. **Merge/deploy em produção é humano.**
7. **Trabalho paralelo exige coordenação umbrella.** Worktree não isola runtime ou serviços.
8. **Integrações pertencem ao projeto.** Nunca presuma fornecedor.
9. **⚠️ Ação bloqueada pra IA: não pare nem fique só pedindo.** Entregue o comando pronto pro humano rodar, ou peça permissão pra rodá-lo.
10. **Nunca re-tente CI no escuro.** Leia os logs e ache a causa raiz antes de re-rodar.
11. **Tempo ocioso vira performance.** Com folga, meça e corte custo: build/test/CI, tokens, latência.

## Próximo passo e faixas

Siga `next[0]` de cada resposta; `tool: null` = pare e peça decisão humana; `fix` diz o que corrigir. Faixa da issue (`tier`): `trivial` = check + receipt; `standard` = start → check → accept → receipt; `complex` = spec + ExecPlan antes. O diff prova a faixa; nunca afrouxe teste, coverage ou policy.

## Fluxo padrão (SDD)

`nano_inspect` (`trace`) → `nano_start` → implementação → `nano_check` → `nano_accept` → `nano_receipt`.
