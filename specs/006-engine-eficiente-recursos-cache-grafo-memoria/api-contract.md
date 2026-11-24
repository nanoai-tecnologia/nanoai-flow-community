# Contrato de API — engine eficiente

Superfície = parâmetros novos em tools existentes + CLI. Nenhuma tool MCP nova.

## `capacity` — `nano_inspect_project { resources: true }` / `nanoctl inspect --resources`

```json
{
  "resources": {
    "platform": "win32", "cores": 8, "parallelism": 8,
    "memory": { "totalMb": 15770, "freeMb": 4300, "reserveMb": 3154 },
    "cpu": { "busyPct": 41, "sampleMs": 500 },
    "agents": { "processes": 20, "memoryMb": 4482, "avgMb": 224 },
    "commands": { "test": { "p50s": 64, "p95s": 71, "memMb": 600, "heavy": true } },
    "slots": { "total": 2, "busy": 1, "holders": [{ "command": "test", "project": "nano-flow", "sinceS": 12 }] },
    "recommend": {
      "maxSessions": { "value": 4, "why": "memória livre acima da reserva / ~224 MB por sessão, limitado pela CPU" },
      "maxSubagents": { "value": 6, "why": "subagent é limitado por rede/cota; custo local baixo" },
      "maxHeavyCommands": { "value": 2, "why": "75% de 8 núcleos e ~600 MB por execução de test" }
    }
  }
}
```

### Fórmula (v1)

```
reserveMb        = max(0.20 * totalMb, 2048)
usableMb         = max(0, freeMb - reserveMb)
cpuFree          = max(0, 0.75 - busyPct/100) * cores
maxHeavyCommands = max(1, min(floor(cpuFree / cpuPerHeavy), floor(usableMb / memPerHeavy)))
maxSessions      = max(1, floor(usableMb / avgSessionMb))
maxSubagents     = max(1, min(8, maxSessions * 2))
maxSessions      = min(maxSessions, supervisedCap, providerSessions?)   # tetos humano e de provedor
ollamaParallel   = max(1, floor((usableMb - localModel.memoryMb) / localModel.kvMbPerSlot))   # só com local_model
```

`supervisedCap` padrão 4 (aceita 3–4); `providerSessions` só existe com `provider_limits` declarado. `cpuPerHeavy` padrão 2 núcleos; `memPerHeavy` e `avgSessionMb` vêm do histórico (`runs.jsonl`) e de `agents.avgMb`, com defaults 600 MB e 250 MB. Todos configuráveis em `.nano/project.yml`.

## `.nano/project.yml` (trecho)

```yaml
resources:
  agent_processes: ["<nome-do-processo-do-host>"]
  slots_dir: "~/.nano/slots"
  queue_timeout_seconds: 600
  cpu_per_heavy: 2
  timeout_stretch_max: 3   # prazo de um comando estica até 3× o timeout_seconds com a máquina carregada; 1 desliga
  timeout_busy_pct: 85     # CPU a partir da qual a janela conta como carregada
```

## `.nano/commands.yml` (trecho)

```yaml
commands:
  test:
    command: node tools/test-suite.mjs
    affected_command: node tools/test-suite.mjs {tests}
    heavy: true
    weight: 1
```

| Campo | Tipo | Padrão | Semântica |
|---|---|---|---|
| `heavy` | boolean | `false` | Comando entra na fila entre sessões: pega uma vaga do semáforo (`resources.slots_dir`) antes de rodar e a devolve ao terminar. Resultado reaproveitado pelo memo da invocação não pega vaga. Filho de quem já tem vaga (`NANO_SLOT_HELD`) não entra na fila de novo. |
| `weight` | inteiro ≥ 1 | `1` | Quantas vagas o comando ocupa. Peso acima do total ainda roda sozinho. Só vale com `heavy: true`. |
| `affected_command` | string | — | Só no comando `test`. Linha usada por `check --affected`; `{tests}` é trocado pelos arquivos de teste alcançados pelo diff (com aspas quando têm espaço). Sem ele, `--affected` cai para a suíte completa com `fallbackReason: "catálogo sem affected_command no comando test"`. Herda `heavy`, `weight` e `timeout_seconds` do `test`. |

Cada execução real (não reaproveitada) vira uma linha em `.nano/cache/runs.jsonl` com `heavy` e `slotted`.

## Resultado de comando pesado

```json
{ "name": "test", "ok": true, "code": 0, "queuedMs": 18450, "slot": { "waited": true, "holders": 2 } }
```

Timeout de fila: `ok: false`, `error: "fila de comandos pesados esgotada após 600 s; vagas ocupadas por: test (projeto-a, 340 s), build (projeto-b, 95 s)"`.

## Grafo — `nano_overview { graph: { query, target, depth } }` / `nanoctl graph <query> <alvo>`

| `query` | Entrada | Saída |
|---|---|---|
| `deps` | arquivo | arquivos importados (diretos) |
| `dependents` | arquivo | arquivos que importam |
| `impact` | arquivo ou `"diff"` | dependentes transitivos até `depth` (padrão 5) + testes alcançados |

```json
{ "graph": { "query": "impact", "target": "src/core/runner.js", "nodes": 14, "tests": ["tests/runtime.test.js"], "omitted": 0, "stale": false } }
```

`nanoctl check --affected` / `nano_run_check { affected: true }`.

Receipt com `affected.mode: "affected"` não é prova para o gate de verificação (`verificationProof` devolve `proven: false` com o motivo `receipt só rodou testes afetados; rode o check completo`).

## Memória

- `nanoctl memory build` / `nano_generate_receipt { memory: "build" }`.
- `nano_generate_receipt { decisions: [{ what, why, files }] }`.

`entries.jsonl`:

```json
{"id":"m-7f","kind":"recurring-failure","what":"gate static falha em branch fora do padrão","fix":"usar prefixo feat|fix|chore|hotfix/","source":"receipts:3","files":["src/core/git.js"],"firstSeen":"2026-11-21","lastSeen":"2026-11-21","count":3,"stale":false}
```

## Formato

- `.nano/receipts/receipts.jsonl`: uma linha = summary compacto + `failures` (comandos que falharam) com stdout/stderr cortados às últimas 20 linhas; a pasta (`checks.json`) guarda 40. `omittedLines` conta sobre a saída original.
- Layout em `.nano/project.yml`: `receipt.layout` ou `receipts.layout` (`jsonl` padrão, `dir`, `both`); com as duas chaves, `receipts.layout` vence.
- `detail: "full"` mantém saída completa.
- Saída para o modelo: JSON compacto. Sem `format: "table"` (experimento removido; ver ExecPlan).

## Erros

- `graph` com alvo fora do repo: erro de input.
- Diretório de vagas não gravável: comando roda, resposta traz `slot: { degraded: true, reason }`.
- `memory build` sem receipts: `{ status: "skipped", reason }`.

## Versionamento

Receipt continua `1.1` (spec 005) com campos aditivos `affected`, `decisions` e, só nas linhas do `receipts.jsonl`, `failures` (declarados em `schemas/receipt.schema.json`). Formato de linha do `receipts.jsonl` versionado por `schemaVersion` em cada linha.
