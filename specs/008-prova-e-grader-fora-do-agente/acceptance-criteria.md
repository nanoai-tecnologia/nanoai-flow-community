# Critérios de aceite — prova e grader fora do agente

## Fase 1 (1.9.4)

### F1-ORC — orçamento que impõe

- [x] CA-01 Orçamento estourado sem progresso verificável: `budgetState` devolve `enforce` e o `next` emite só o passo de parada. Com progresso verificável (critério marcado ou check vermelho→verde), não emite `enforce`.
- [x] CA-02 Mesma sequência de tool calls repetida 3 vezes sem mudança de `stateId`: `next` marca `loopDetected` e inclui o passo de parada. Uma repetição com mudança de `stateId` entre elas não marca.
- [x] CA-03 `start` de novo na mesma issue não zera o pool de tentativas; zerar só com override humano registrado.
- [x] CA-04 Falha `infra` (timeout sem saída, erro de spawn) não consome tentativa do pool nem conta para `loopDetected`; falha `code` consome.

### F1-RCP — receipt mais honesto

- [x] CA-05 Receipt com `usage` sintético conhecido traz `turns`, `cacheReadRatio` e `failedAttemptCost` iguais ao cálculo manual.
- [x] CA-06 `receipt stats` mostra `failedAttemptCost` ao lado de `billedCostPerAccepted`; `turns` e `cacheReadRatio` por faixa (mediana e p90).
- [x] CA-07 Receipt 1.4 e 1.3 convivem: leitor aceita os dois; só agrega juntos sob a mesma chave `harness`.

### Fechamento da fase 1

- [ ] CA-08 Eval k ≥ 5 da fase 1 contra a 1.6.2 registrado no ExecPlan: qualidade sem perda fora do ruído; `turns`, `cacheReadRatio` e `failedAttemptCost` medidos; nenhuma tarefa cortada por `enforce`/`loopDetected` enquanto ainda progride.

## Fases seguintes (fora da 1.9.4)

> Critérios detalhados ao abrir cada marco. Metas de aceite pretendidas, uma por fase:

- [ ] CA-F2 Registro externo pega 100% das omissões/edições de ação dos cenários de teste (editar-rodar-restaurar, ação executada e ausente da cadeia); `receipt verify` recusa cadeia truncada.
- [ ] CA-F3 Adulteração de oráculo via objeto git, `conftest`, stub ou `__eq__`/assert detectada nos cenários; grade reproduzida em checkout limpo que diverge da relatada vira achado; verificador executável só roda isolado.
- [ ] CA-F4 `evolve verify` com `pass^k` de variância exata e correção para testes múltiplos: falsa evolução ≤ α declarado; execução que violou regra filtrada antes da escolha; ganho decomposto (overfit/compute/residual).
- [ ] CA-F6 Pacote fora do catálogo/registro ou sem a última versão barrado no `deps:verify`; diff em CI/allow-rules/branch protection vira aprovação humana; texto oculto de issue/PR removido no `start`; lockfile da config emitida conferido.
- [ ] CA-F7 Nenhum caminho de `accept`/merge autorizado por score agregado ou juiz LLM (invariante exercitada pelo eval); juiz, quando presente, reporta falso-aceite.
