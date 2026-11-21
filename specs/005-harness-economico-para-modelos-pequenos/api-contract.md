# Contrato de API — harness econômico para modelos pequenos

Superfície = tools MCP + CLI (paridade). Sem HTTP.

## Envelope MCP

```json
{"content":[{"type":"text","text":"<JSON compacto>"}]}
```

Mudança: `JSON.stringify(data)` em vez de `JSON.stringify(data, null, 2)`. Erros continuam com `isError: true`.

## Campo `next` (tools de fluxo)

```json
{
  "next": [
    { "tool": "nano_run_check", "args": {}, "cli": "nanoctl check", "why": "issue pronta; validar antes de aceitar" }
  ]
}
```

| Campo | Tipo | Regra |
|---|---|---|
| `tool` | string \| null | nome da tool MCP; `null` = ação humana |
| `args` | object | argumentos prontos para a chamada |
| `cli` | string | equivalente CLI (paridade) |
| `why` | string | ≤ 120 caracteres |
| `fix` | string[] ou ausente | 1–3 linhas acionáveis em falha de gate; arquivo e regra primeiro; sem log cru |

Tabela de transição (faixa `standard`):

| Tool | Resultado | `next` |
|---|---|---|
| `nano_start` | ready | `nano_run_check` |
| `nano_start` | blocker | `[]` + `why` do blocker (`tool: null`) |
| `nano_run_check` | passed, prova de verificação presente ou policy desligada | `nano_accept { issue }` |
| `nano_run_check` | passed só com `skipProjectCommands`, `require_verification_proof` ligado | `nano_run_check { skipProjectCommands: false }` (gera a prova) |
| `nano_run_check` | failed | `[]` com `why` = primeiro gate falho e `fix` (corrigir e repetir) |
| `nano_run_check` | failed pela K-ésima vez no mesmo gate | `[]` + dica neutra de escalonamento (`tool: null`) |
| qualquer | orçamento da faixa ou cap de CI estourado | `[{ tool: null, why }]` (parar e pedir humano) |
| `nano_start` | ready, `best_of_n` > 1 | `nano_rank_candidates { candidates }` depois de gerar N worktrees |
| `nano_accept` | `oracle:tamper` | `[{ tool: null, why }]` (override humano ou reverter o afrouxamento) |
| `nano_accept` | passed | `nano_generate_receipt { issue }` |
| `nano_accept` | `tier-underdeclared` | `nano_start { issue, tier: <mínima> }` (re-entrada na faixa correta) |
| `nano_generate_receipt` | passed | `[]` (concluído) |
| `nano_doctor` | gaps | até 3 correções de maior severidade, incluindo lacunas de `capability:oracle` |

Faixa `trivial`: `nano_run_check` passed → `nano_generate_receipt` (a linha da prova de verificação vale igual).

`nano_rank_candidates` fica fora da tabela: não faz parte do fluxo `start→receipt`.

## Parâmetros novos

| Tool | Parâmetro | Tipo | Padrão |
|---|---|---|---|
| `nano_run_check`, `nano_doctor`, `nano_overview` | `detail` | `"concise" \| "full"` | `"concise"` |
| `nano_start` | `tier` | `"trivial" \| "standard" \| "complex"` | da issue, senão `standard` |
| `nano_generate_receipt` | `issue` | string | — |
| `nano_generate_receipt` | `usageFrom` | string (path relativo) | — |
| `nano_generate_receipt` | `stats` | boolean | `false` |

CLI: `nanoctl check --detail full`, `nanoctl start <issue> --tier trivial`, `nanoctl receipt --issue <id> --usage-from <path>`, `nanoctl receipt stats [--by tier|model] [--since <data>]`.

## Payloads

### `.nano/usage.json` (adapter `file`)

```json
{ "models": ["model-a"], "turns": 14, "toolCalls": 31,
  "tokens": { "input": 41000, "output": 6200, "cacheRead": 390000, "cacheWrite": 22000 } }
```

### `.nano/pricing.yml`

```yaml
currency: USD
models:
  model-a: { input: 3.00, output: 15.00, cacheRead: 0.30, cacheWrite: 3.75 }   # por 1M tokens
```

### `.nano/project.yml` (trecho)

```yaml
usage:
  adapter: transcript-jsonl      # none | file | transcript-jsonl
  transcript:
    role_key: message.role
    model_key: message.model
    usage_key: message.usage
    fields: { input: input_tokens, output: output_tokens, cacheRead: cache_read_input_tokens, cacheWrite: cache_creation_input_tokens }
```

### `.nano/policies/ceremony.yml`

```yaml
schema_version: 1.0
default_tier: standard
sensitive_paths: ["contracts/**", "schemas/**", "**/migrations/**", ".nano/policies/**", ".nano/permissions.yml"]
escalate_after: 3
ci_rounds: 2
tiers:
  trivial:  { steps: [check, receipt], max_files: 3, max_lines: 60, allow_sensitive: false, best_of_n: 1, budget: { turns: 15 } }
  standard: { steps: [start, check, accept, receipt], max_files: 15, max_lines: 600, allow_sensitive: true, best_of_n: 1, budget: { turns: 60 } }
  complex:  { steps: [spec, execplan, start, check, accept, receipt], best_of_n: 3 }
```

## Respostas e erros

- `receipt stats` sem receipts com `usage`: `{ status: "skipped", reason }`, exit 0.
- `pricing.yml` inválido: erro de validação com caminho da chave; receipt segue sem custo.
- `tier` inválido em `nano_start`: erro de input listando valores aceitos.
- Gap novo em `accept`: `tier-underdeclared` (severity `blocker`) com `{ declared, minimum, files, lines, sensitive[] }`.
- Gate novo `oracle:tamper` (severity `blocker`) com `findings: [{ kind, file, detail }]`, `kind` em `test-removed | test-emptied | skip-added | threshold-lowered | policy-edited | test-command-changed`, e `fix` apontando override ou reversão.

## Versionamento

- Receipt `schemaVersion` `1.1` (aditivo); `schemas/receipt.schema.json` atualizado com `usage`, `usageReason`, `usageWarnings`, `issue`, `tier`. `projectCommandsRun` e `headSha` (gate de verificação) continuam.
- Métricas agregadas não fazem parte deste contrato: catálogo no umbrella, visão Enterprise (ADR 0008 §4).
- Envelope compacto não muda versão de protocolo MCP.
