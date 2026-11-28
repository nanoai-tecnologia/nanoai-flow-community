# Contrato de UI — prova e grader fora do agente

UI = saída humana da CLI.

## Telas (fase 1)

- `nanoctl receipt stats`: `failedAttemptCost` ao lado do custo faturado por tarefa aceita; `turns` e `cacheReadRatio` por faixa (mediana · p90).
- `nanoctl next`: quando `budget.state = enforce` ou `loopDetected`, a primeira linha é o passo de parada `⛔ orçamento esgotado sem progresso — reporte e decida continuar/abortar` (ou `⛔ laço detectado: <tool> ×3 sem mudança de estado`), com os números.

## Estados e componentes

- `enforce` difere de `warning` (spec 007): `warning` é aviso a 70% e segue o fluxo; `enforce` **para** e exige decisão.
- Pool de tentativas: `tentativas 3/3 (issue <id>)` na saída do `next` quando chega ao teto.

## Validações e UX

- Mensagens em pt-BR; `--json` imprime o payload da tool.
- Nenhuma mensagem nova exige interação além do passo de parada (que é decisão humana explícita).

## Fases seguintes (esqueleto)

- **F2** `nanoctl receipt verify`: bloco de completude (`ações registradas N / executadas M / faltando: …`) além da integridade da cadeia.
- **F3** `nanoctl check --issue`: bloco "Re-grade (host)" quando a grade reproduzida diverge da relatada.
- **F6** `nanoctl deps verify`: lista pacote fora do catálogo/registro ou sem a última versão, com a correção.
