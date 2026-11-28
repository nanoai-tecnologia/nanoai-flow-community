# Contrato de banco — prova e grader fora do agente

Sem banco. Arquivos locais.

## Tabelas e entidades

| Arquivo | Versionado | Conteúdo | Fase |
|---|---|---|---|
| `.nano/state/flow.json` | não | já existe; ganha `attempts` por issue (pool que não reinicia, RF-ORC-3), histórico de sequência de tool calls para o detector de laço (RF-ORC-2) | 1 |
| `.nano/receipts/receipts.jsonl` | sim | linhas 1.4 com `turns`, `cacheReadRatio`, `failedAttemptCost`, `budget.state` | 1 |
| registro externo de tool calls | não (fora da worktree) | append-only, fora do alcance do agente; fonte para `receipt verify` de completude | 2 |
| âncora externa da cabeça da cadeia | não (fora da worktree) | digest da cabeça da cadeia de receipts, append-only | 2 |
| `.nano/config.lock` | sim | SHA-256 da config emitida, skills e servidores MCP com versão fixa | 6 |

## Relações e constraints

- O pool de tentativas (`flow.json`) é chaveado por issue e **não reinicia** num novo `start`; reiniciar exige override humano registrado (senão o agente zeraria para contornar o teto) — mesma regra do snapshot de integridade da spec 007.
- O registro externo e a âncora (fase 2) ficam **fora** do workspace que o agente edita; o engine só lê para comparar. Nunca são graváveis pelo agente.

## Migrations previstas

- Receipt 1.3 → 1.4 é aditivo; leitores aceitam as duas versões.
- `init`/`sync` propõem as chaves novas de `budget` (propor, não aplicar: policy é humana).
