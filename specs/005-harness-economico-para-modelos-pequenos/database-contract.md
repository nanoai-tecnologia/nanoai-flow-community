# Contrato de banco — harness econômico para modelos pequenos

Sem banco. Persistência continua em arquivos portáteis.

## Tabelas e entidades

| Arquivo | Entidade | Mudança |
|---|---|---|
| `.nano/receipts/<id>/summary.json` | Receipt | + `usage`, `usageReason`, `usageWarnings`, `issue`, `tier` (schema 1.1); `projectCommandsRun` e `headSha` mantidos (lidos por `verificationProof`) |
| `.nano/usage.json` | Uso declarado (adapter `file`) | novo, opcional, consumido e não versionado (ignorar no git) |
| `.nano/pricing.yml` | Tabela de preços do projeto | novo, opcional, versionado |
| `.nano/policies/ceremony.yml` | Política de faixas | novo, emitido pelo `init` com defaults (limites, `best_of_n`, `budget`, `escalate_after`, `ci_rounds`) |

## Relações e constraints

- Receipt → issue por `issue` (string). Agregação de `receipt stats` agrupa por `issue` e considera só issues com `accept` passado.
- `usage.models[]` → chaves de `pricing.yml.models` (match exato; sem match = sem custo).

## Migrations previstas

- Nenhuma migração de dados. Receipts 1.0 existentes ficam válidos e entram em `stats` como "sem uso".
- `nanoctl sync` passa a propor `ceremony.yml` em projetos já inicializados (3-way, dry-run por padrão).
