# Contexto local — extension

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

> Escopo local: regras críticas duplicadas da raiz. Contexto completo: releia o `AGENTS.md` da raiz.

> Entrega exige `nano_check` verde e `nano_receipt`.

> Fonte única: `.nano/model/rules.md` — edite lá e rode `nanoctl emit`.
