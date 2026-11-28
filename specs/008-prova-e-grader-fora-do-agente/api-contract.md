# Contrato de API — prova e grader fora do agente

Fase 1 = campos novos em receipts e no `budgetState`/`next` existentes. Nenhuma tool MCP nova na fase 1. As fases seguintes (F2 `receipt verify` de completude, F3 re-grade, F6 `deps:verify`) detalham sua superfície ao abrir o marco.

## Receipt 1.4 (aditivo sobre 1.3)

```json
{
  "schemaVersion": "1.4",
  "turns": 23,
  "cacheReadRatio": 0.78,
  "failedAttemptCost": { "amount": 1.42, "currency": "USD", "attempts": 2 },
  "budget": { "state": "enforce", "loopDetected": false, "attemptsUsed": 3, "attemptsMax": 3 }
}
```

- `turns`: passos do agente na issue (passos do `next` que não são `tool: null`).
- `cacheReadRatio`: `cacheRead / (input + cacheRead)`; ausente sem `cacheRead`.
- `failedAttemptCost`: custo faturado somado das tentativas não aceitas da issue.
- `budget.state`: `ok | warning | enforce` (`warning` já existe na spec 007; `enforce` é novo).

## `budgetState` / `next` (fase 1)

- `budgetState` devolve `{ state: "enforce", reason: "sem progresso verificável desde <marco>" }` quando o orçamento estoura sem progresso (RF-ORC-1).
- `next`, com `enforce` ou `loopDetected`, emite um passo `tool: null` "reporte e decida continuar/abortar" (com os números do orçamento) antes de qualquer outro.
- `loopDetected: true` quando a mesma sequência de tool calls se repete `budget.loop_repeats` vezes sem mudança de `stateId`.

## Chaves novas de policy (propostas por `init`/`sync`, aplicação humana)

```yaml
# .nano/quality.yml  (ou budget.yml, conforme o layout atual)
budget:
  loop_repeats: 3            # RF-ORC-2
  attempts_per_issue: 3      # RF-ORC-3
  # warn_pct: 70            # já existe (spec 007)
```

## Fases seguintes (esqueleto)

- **F2** `receipt verify` passa a reportar `completeness: { recorded, executed, missing[] }` além de `integrity`.
- **F3** `check --issue` ganha bloco de re-grade pelo host; `oracle:tamper` ganha os novos padrões como subtipos.
- **F6** `deps:verify` como gate novo; `start` reporta `sanitizedInputs` (texto oculto removido).
