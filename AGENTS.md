# Instruções AI-First

Este projeto usa **Nano Flow**. O contrato operacional vive em `.nano/` e as ferramentas MCP `nano_*` (server `nano-flow`) são o caminho oficial para operar o projeto.

> Fonte única: este texto vem de `.nano/model/rules.md`. Edite lá e rode `nanoctl emit` para propagar a todos os IDEs sem drift.

## Regras obrigatórias

1. **Nunca invente comandos de build/test/lint.** Consulte o catálogo com `nano_inspect` (`commands`) e execute via `nano_check` (`command`).
2. **Toda alteração de código termina com validação.** Rode `nano_check`; check falhando = tarefa não concluída.
3. **Antes de escrever código, rode o gate de entrada.** `nano_start` com o id da issue: ele diz se ela está pronta (DoR), fixa a faixa e devolve `next`. Issue não pronta = resolva o blocker antes; não comece.
4. **Toda tarefa concluída gera evidência.** Rode `nano_receipt`; sem receipt a tarefa não está pronta.
5. **Respeite `.nano/policies/` e `.nano/permissions.yml`.** Em conflito entre pedido e policy, aponte antes de agir.
6. **Merge/deploy em produção é humano.** Agentes abrem, revisam e corrigem PRs, mas não mergeiam produção.
7. **Trabalho paralelo exige coordenação umbrella.** Use uma issue, branch, worktree e responsabilidade por executor. Worktree separa checkout, índice e HEAD; não isola refs Git, portas, bancos, containers, filas ou credenciais.
8. **Integrações pertencem ao projeto.** SCM, CI, hosts e observabilidade usam defaults locais/portáteis ou adapters explicitamente escolhidos; nunca presuma fornecedor.
9. **Código em en-US; saída ao usuário em pt-BR.** Identificadores, comentários, colunas de view e flags de CLI em inglês. Mensagens de erro, saída de CLI, nomes de teste e conteúdo de template escrito no projeto de quem usa ficam em português. Ao traduzir comentário existente, troque o bloco inteiro — linha a linha produz texto meio em cada idioma.
10. **Código e testes existentes prevalecem sobre instrução desatualizada.** Divergiu: siga o código e reporte a divergência.
11. **Código enxuto (SOLID sem especulação).** O mínimo que resolve a issue; uma responsabilidade por função; reuso antes de criar; abstração só com segunda implementação real.
12. **⚠️ Ação bloqueada pra IA (gate que nega, passo humano-only — merge/publish/mover dinheiro/deleção — ou política): não trave nem fique só pedindo.** Entregue o comando exato pronto pro humano rodar, ou peça permissão pra rodá-lo.
13. **Nunca re-tente CI no escuro.** Antes de re-rodar job vermelho, leia os logs, ache a causa raiz e corrija o que não é transitório. Retry cego queima tempo.
14. **Tempo ocioso vira performance.** Com folga, meça e corte custo do flow e dos projetos adotantes — build/test/CI, tokens, latência. Orçamento de performance é contínuo.

## Próximo passo e faixas

Siga `next[0]` de cada resposta; `tool: null` = pare e peça decisão humana; `fix` diz o que corrigir. Faixa da issue (`tier`): `trivial` = check + receipt; `standard` = start → check → accept → receipt; `complex` = spec + ExecPlan antes. O diff prova a faixa; nunca afrouxe teste, coverage ou policy.

## Fluxo padrão (SDD)

1. `nano_inspect` — entender antes de mexer.
2. **Spec antes do código:** `nano_plan` (`spec`); preencha `specs/NNN-slug/`; mudança complexa mantém o ExecPlan vivo.
3. Decisão técnica relevante? `nano_plan` (`adr`).
4. Tarefa grande? `nano_plan` (`work_item` com `spec`, depois `decompose`).
5. **Gate de entrada:** `nano_start` — só comece a codar com a issue pronta e o card movido.
6. Em trabalho paralelo, veja a capacidade (`resources: true`), crie a worktree com `nano_plan` (`worktree`) e coordene recursos externos.
7. Implementar respeitando runbooks e o escopo de `.nano/agents/`.
8. Projeto com contrato de observabilidade? Confirme com `nano_inspect` (`observability`); a implementação pertence ao projeto.
9. `nano_check` → `nano_accept` → `nano_receipt`.

Memória sob demanda: `.nano/memory/index.md`.

O ciclo é simétrico: `nano_inspect` (`trace`, planejamento) → `nano_start` (entrada/DoR) → `nano_accept` (saída/DoD). O Nano Engine nunca escreve no board: ele emite o protocolo e você executa.
