# Spec: engine eficiente — recursos, cache, grafo, memória e formato

## Objetivo

Fazer o Nano Engine **não travar a máquina, não desperdiçar cache, não obrigar o agente a ler o que não precisa e lembrar o que o repositório aprendeu**. Cinco frentes, em ordem de retorno:

1. **Recursos da máquina:** capacidade medida + semáforo entre sessões para comandos pesados. O agente sabe quantas sessões/subagents/gates cabem; o engine garante que comandos pesados não disputem a máquina.
2. **Cache de prompt:** gate que reprova conteúdo volátil no contexto emitido + taxa de cache por tarefa (complementa o `usage` da spec 005).
3. **Grafo de código:** grafo de imports incremental para consulta (`deps`, `dependents`, `impact`) e **testes afetados**, reduzindo o tempo do `check`.
4. **Memória do repositório:** índice curto, versionado e neutro de host, destilado de receipts, overrides e gates falhos; lido sob demanda.
5. **Formato:** receipts em JSONL anexável, stdout truncado, fim da duplicação md+json lida pelo agente. A saída para o modelo continua JSON compacto.

Continua valendo: engine zero-token, agnóstico, sem dependência nova, paridade CLI+MCP, nada sai da máquina (ADR 0008 §3 do umbrella).

Origem: escrita na linha `jeanstayne/nano-flow` (1.3.0) e trazida para a Community pela ADR 0008 §7 do umbrella `nanoai-flow`, ajustada ao que a Community 1.5.0 já tem (ver "O que já existe" e o ExecPlan).

## Norte

| Frente | Métrica | Meta |
|---|---|---|
| Recursos | comandos pesados simultâneos acima da capacidade | 0 (fila em vez de disputa) |
| Recursos | máquina sem memória livre abaixo da reserva por causa de gates | 0 ocorrências no dogfood |
| Cache | conteúdo volátil em arquivo emitido | 0 (gate) |
| Cache | taxa de cache em sessão longa (≥ 20 turnos) | medida; alvo ≥ 85% |
| Contexto | linhas de `AGENTS.md`/`CLAUDE.md` emitidos | ≤ ~100 (índice), gate `context:budget` |
| Grafo | regressões em tarefa aceita | queda medida com o mapa código→teste no `start` |
| Grafo | tempo do gate de testes em mudança de 1 arquivo neste repo | −60% ou mais vs suíte completa (~6,5 min hoje) |
| Memória | receipts com decisões/lições reais em vez de texto fixo | 100% dos receipts de tarefa aceita |
| Formato | bytes por receipt | −80% ou mais vs layout em pasta atual |

## Escopo

1. **`capacity`**: medição de CPU (amostrada, funciona no Windows), memória total/livre, paralelismo disponível, processos de agente ativos e custo histórico por comando; recomendação de `maxSessions`, `maxSubagents`, `maxHeavyCommands`. Exposto como parâmetro `resources: true` em `nano_inspect_project` e `nanoctl inspect --resources` (sem tool nova).
2. **Semáforo de comandos pesados** no runner: comandos marcados `heavy: true` em `.nano/commands.yml` pegam vaga num diretório de vagas do usuário (compartilhado entre sessões e worktrees), com PID, prazo e limpeza de vaga órfã. Sem vaga: fila com timeout; resposta diz quanto esperou. Cobre o `max_parallel` que a spec 004 deixou como evolução.
3. **Concorrência de testes guiada por capacidade** no `test-suite` do engine, só depois de provar que a suíte é segura em paralelo.
4. **Gate `context:cache-stable`**: reprova data, hora, UUID, hash, contador ou caminho absoluto em arquivos emitidos (`AGENTS.md`, `CLAUDE.md`, regras de host, skills).
4a. **Gate `context:budget`**: `AGENTS.md`/`CLAUDE.md` emitidos com no máximo ~100 linhas, como índice que aponta para `.nano/` e docs; cada skill com no máximo 3 módulos.
5. **Grafo de imports** (`.nano/cache/graph.json`, fora do git): extração por linguagem reaproveitando os analyzers, atualização incremental por hash de arquivo; consultas `deps`, `dependents`, `impact` via `nano_overview { graph: ... }` e `nanoctl graph`.
6. **Testes afetados**: `check --affected` roda só os testes alcançáveis a partir do diff pelo grafo; fallback para suíte completa quando o grafo não cobre o arquivo ou a mudança toca config.
6a. **Mapa código→teste no `start`**: antes de codar, o `start` entrega os testes que cobrem os arquivos que a issue vai tocar ("estes testes cobrem o que você vai mexer").
6b. **Mapa do repositório ranqueado** com orçamento fixo de tokens, sob demanda (`nano_overview { graph: { query: "map" } }`).
7. **Memória do repositório**: `.nano/memory/index.md` (≤ 60 linhas) + `.nano/memory/entries.jsonl`, atualizados só de forma incremental e determinística a partir de sucessos e falhas reais dos receipts, overrides e falhas recorrentes; nenhuma entrada vira regra emitida sem passar por gate ou aprovação humana; cada entrada com fonte, data e caminho; entradas com caminho inexistente expiram. `agent-decisions.md` do receipt passa a registrar decisões fornecidas pelo agente (`decisions` no receipt).
8. **Formato**: `.nano/receipts/receipts.jsonl` (uma linha por receipt, compacta) + stdout/stderr truncados (últimas 40 linhas por comando, com contagem do que foi omitido); arquivos raiz `.json` continuam para máquina e o texto emitido orienta o agente a ler só o `.json`.
9. **Recomendação de capacidade com tetos humanos e de provedor**: no máximo 3–4 sessões supervisionadas, independente do hardware; cota/rate limit do provedor como segundo teto; com modelo local declarado, sugestão de `OLLAMA_NUM_PARALLEL` pela memória livre.

## O que já existe na Community e esta spec não refaz

- **Check paralelo com reuso** (spec 004, ADR 0007 do umbrella): `parallel: true` e o reuso de resultados dentro da invocação já existem. O semáforo entra **embaixo** deles: resultado reaproveitado não pega vaga, e filhos pesados de um `parallel` disputam as vagas como qualquer outro comando.
- **Gate de verificação** (`src/core/verification.js`, policy `require_verification_proof`): já exige receipt verde do check completo no commit atual. Em vez da policy nova `full_suite_on_accept` do texto original, `--affected` passa a ser lido por esse gate: receipt de execução só com testes afetados **não** é prova de verificação.
- **Força do oráculo** (`capability:oracle`): `--affected` não altera o score do oráculo; a suíte completa continua sendo o oráculo de conclusão.
- **`rank` de candidatos** (`nano_rank_candidates`): avaliar N worktrees com os comandos do projeto é exatamente o caso de vários comandos pesados ao mesmo tempo. Ele passa pelo semáforo sem mudança própria, e `capacity.maxSubagents` informa quantos candidatos cabem.

## Não-escopo

- Embeddings, banco vetorial ou qualquer coisa que exija modelo (quebra zero-token).
- Compactação binária ou gzip de contexto: não reduz tokens lidos pelo modelo.
- Formato tabular (TOON ou `format: "table"`) para o modelo: economiza até 18% de tokens mas custa ~9 pp de acerto em agentes e quebra chamadas paralelas de tools ("Notation Matters", arXiv 2605.29676). JSON compacto continua o formato.
- SQLite no engine (`node:sqlite` exige Node ≥ 22.5; a Community suporta Node ≥ 20). Reavaliar quando o mínimo subir.
- Limitar cota de API/tokens do provedor (fora do alcance do engine; o `usage` da spec 005 só mede).
- Grafo de chamadas (call graph) e tree-sitter: fase seguinte, como adapter opt-in.
- Matar ou pausar sessões do host: o engine só informa e enfileira os próprios comandos.
- Memória organizacional que cruza repositórios: visão Enterprise (ADR 0008 §4). Aqui a memória é de um repositório.

## Contexto

Medições em 2026-11-21 (máquina de desenvolvimento, Windows 11):

- 8 núcleos, 15,4 GB RAM, 4,2 GB livres; 20 processos do host de agente somando ~4,5 GB (~220 MB cada).
- `os.loadavg()` devolve `[0, 0, 0]` no Windows: carga precisa ser amostrada por `os.cpus()` em dois instantes.
- Suíte da Community 1.5.0: 398 testes, ~392 s em `npm test`, rodando `node --test --test-concurrency=1` (serial, `tools/test-suite.mjs`); `test` e `coverage` do catálogo com timeout de 600 s.
- Runner (`src/core/runner.js`) faz `spawn` sem controle entre processos; `runParallel` (spec 004) roda filhos com `Promise.all` sem limite.
- Receipts: `checks.json` em JSON indentado com o resultado completo dos comandos; `agent-decisions.md` contém só uma linha fixa; `history.jsonl` guarda só score/nível.
- Analyzers por linguagem medem só tamanho de função (e agora extraem o nome dela); não há grafo de imports.
- Emissores não usam data/hora hoje (bom para cache), mas nada impede regressão.
- Arquivos raiz `START`, `TRACE`, `ACCEPTANCE` existem em `.md` e `.json` com o mesmo conteúdo.
- `verificationProof` lê o receipt mais recente como diretório (`.nano/receipts/<id>/summary.json`).

Depende da spec 005 para `usage` (taxa de cache) e `tier` (impacto do grafo pode subir a faixa).

## Critérios de aceite

Ver `acceptance-criteria.md`.
