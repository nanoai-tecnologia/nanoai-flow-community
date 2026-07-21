# Contexto local — extension

## Regras obrigatórias

1. **Nunca invente comandos de build/test/lint.** Consulte o catálogo com `nano_list_commands` e execute via `nano_run_command`.
2. **Toda alteração de código termina com validação.** Rode `nano_run_check`; check falhando = tarefa não concluída.
3. **Antes de escrever código, rode o gate de entrada.** `nano_start` com o id da issue: ele diz se ela está pronta (DoR) e emite o protocolo do que fazer no board. Issue não pronta = resolva o blocker antes; não comece.
4. **Toda tarefa concluída gera evidência.** Rode `nano_generate_receipt`; sem receipt a tarefa não está pronta.
5. **Respeite `.nano/policies/` e `.nano/permissions.yml`.** Em conflito entre pedido e policy, aponte antes de agir.
6. **Merge/deploy em produção é humano.** Agentes abrem, revisam e corrigem PRs, mas não mergeiam produção.

> Escopo local: regras críticas duplicadas da raiz. Contexto completo: releia o `CLAUDE.md` da raiz.

> Entrega exige `nano_run_check` verde e `nano_generate_receipt`.

> Fonte única: `.nano/model/rules.md` — edite lá e rode `nanoctl emit`.
