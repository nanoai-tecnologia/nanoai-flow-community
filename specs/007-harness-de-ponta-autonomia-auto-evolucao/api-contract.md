# Contrato de API — harness de ponta (onda A)

Superfície = campos novos em tools e receipts existentes. Nenhuma tool MCP nova.

## Receipt 1.2 (aditivo sobre 1.1)

```json
{
  "schemaVersion": "1.2",
  "stateId": "sha256:…",
  "harness": {
    "engine": "1.7.0", "edition": "community", "tier": "standard",
    "toolsHash": "sha256:…", "rulesHash": "sha256:…",
    "gates": ["static", "context:budget", "context:cache-stable", "oracle:tamper", "oracle:snapshot"]
  },
  "autonomy": { "humanSteps": 1, "unattendedMaxS": 1840, "gateFailures": { "test": 2 }, "checks": 4 },
  "usage": { "coldCacheGaps": [{ "afterTurn": 12, "pauseS": 540 }] },
  "commands": [{ "name": "test", "ok": false, "failureClass": "code" }]
}
```

- `stateId` (A4): hash de `HEAD` + `git diff --binary HEAD` + arquivos não rastreados e não ignorados.
- `harness` (A2): sempre presente; `toolsHash` é o hash do `tools/list` servido pela edição instalada.
- `autonomy` (A7): calculado de `.nano/state/flow.json` para a issue; ausente sem `--issue`.
- `failureClass` (A7): `infra` | `code`.
- `coldCacheGaps` (A2): só com adapter que forneça horário por turno.

## `receipt stats`

```json
{
  "groups": [{
    "key": { "tier": "standard", "toolsHash": "sha256:…" },
    "tasks": 12,
    "billedCostPerAccepted": { "median": 0.42, "p90": 1.10, "p25": 0.30, "p75": 0.61, "cv": 0.55, "currency": "USD" },
    "tokens": { "input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0 },
    "autonomy": { "humanSteps": { "median": 1, "p90": 3 }, "unattendedMaxS": { "median": 1500, "p90": 3600 } },
    "warnings": []
  }]
}
```

`warnings` inclui `"amostra pequena (< 5 tarefas)"` quando couber. Sem `.nano/pricing.yml`: `billedCostPerAccepted: null` + `reason`.

## `next` com aviso de orçamento (A6)

```json
{ "tool": null, "why": "70% do orçamento da faixa (tokens 70.000/100.000); reporte progresso e decida continuar", "fix": [".nano/policies/ceremony.yml budget.warn_pct ajusta o limiar."] }
```

## Achado `oracle:snapshot` (A5)

```json
{ "name": "oracle:snapshot", "status": "failed", "issue": "E7-A5", "changed": ["tests/flow.test.js"], "removed": [], "added": ["tests/ignored-helper.test.js"], "fix": ["oráculo mudou depois do start; só override humano libera: nanoctl override add --issue E7-A5 --finding oracle:snapshot"] }
```

## Configuração

| Arquivo | Chave | Padrão | Requisito |
|---|---|---|---|
| `.nano/policies/quality.yml` | `context_budget.mcp_bytes` | 8540 | RF-A3-2 |
| `.nano/policies/quality.yml` | `context_budget.conditional_allow` | `[]` | RF-A1-2 |
| `.nano/policies/ceremony.yml` | `budget.warn_pct` | 70 | RF-A6-1 |
| `.nano/project.yml` | `usage.cache_ttl_seconds` | 300 | RF-A2-4 |

## Gates novos

| Gate | Tipo | Quando |
|---|---|---|
| `context:conditional-rules` | aviso | regra emitida condicional (A1) |
| `context:mcp-budget` | falha | `tools/list` acima do limite (A3) |
| `oracle:snapshot` | falha, só humano libera | oráculo mudou depois do `start` (A5) |
| `verification:state` | falha | prova de estado antigo no `accept` (A4) |
