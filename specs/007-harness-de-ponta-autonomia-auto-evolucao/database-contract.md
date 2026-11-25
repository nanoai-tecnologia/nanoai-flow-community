# Contrato de banco — harness de ponta

Sem banco. Arquivos locais.

## Tabelas e entidades

| Arquivo | Versionado | Conteúdo | Onda |
|---|---|---|---|
| `.nano/state/integrity.json` | não | snapshot de hash dos oráculos por issue | A5 |
| `.nano/state/flow.json` | não | já existe; ganha eventos de passo humano e check por issue; `lastCheck` ganha `stateId` (A4) e, em check verde, `contentTree` (oid da árvore de conteúdo, revisão pós-eval) | A4, A7 |
| `.nano/receipts/receipts.jsonl` | sim | linhas 1.2 com `stateId`, `harness`, `autonomy` | A2, A4, A7 |
| `.nano/cache/check-results/` | não | resultado de check por chave de conteúdo | B1 |
| `.nano/evolution/variants.jsonl` | sim | variantes do ciclo de evolução: linhagem, diff, predição, métricas, veredito | C1 |
| `.nano/evolution/digest.md` | sim | digest do último ciclo (gaps reproduzidos, propostas) | C1 |

## Relações e constraints

- `integrity.json` é chaveado por issue; `start` de novo na mesma issue regrava só com override humano registrado (senão o agente reiniciaria o snapshot para esconder a mudança).
- Linha de `variants.jsonl` referencia a issue, o receipt e o resultado do eval; nunca é apagada (variante rejeitada fica).

## Migrations previstas

- Receipt 1.1 → 1.2 é aditivo; leitores aceitam as duas versões.
- `init`/`sync` propõem as chaves novas de `quality.yml` e `ceremony.yml` (propor, não aplicar: policy é humana).
