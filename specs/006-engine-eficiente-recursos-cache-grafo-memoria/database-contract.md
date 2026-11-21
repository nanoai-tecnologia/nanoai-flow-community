# Contrato de banco — engine eficiente

Sem banco. Arquivos locais.

## Tabelas e entidades

| Arquivo | Versionado | Conteúdo |
|---|---|---|
| `<slots_dir>/<id>.slot` | não (home do usuário) | vaga: PID, host, comando, projeto, `expiresAt` |
| `.nano/cache/runs.jsonl` | não | execução: comando, duração, código, memória livre antes/depois |
| `.nano/cache/graph.json` | não | nós (arquivo, hash, linguagem) + arestas de import |
| `.nano/memory/entries.jsonl` | sim | entradas de memória do repositório |
| `.nano/memory/index.md` | sim | resumo ≤ 60 linhas |
| `.nano/receipts/receipts.jsonl` | sim | uma linha por receipt; lida também por `verificationProof` |

## Relações e constraints

- Vaga pertence a um PID; PID morto ou `expiresAt` vencido = vaga livre.
- `graph.json` invalida nó quando o hash do arquivo muda; aresta para arquivo removido some na próxima atualização.
- Entrada de memória referencia receipts por `receiptId` e arquivos por caminho relativo; caminho inexistente = `stale`.

## Migrations previstas

- `nanoctl receipt migrate` converte pastas de receipt existentes em linhas do `receipts.jsonl` (idempotente; não apaga as pastas).
- `init`/`sync` adicionam `.nano/cache/` ao `.gitignore` e `heavy: true` aos comandos do template.
