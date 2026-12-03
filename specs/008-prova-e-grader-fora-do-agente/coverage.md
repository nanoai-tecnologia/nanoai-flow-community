# Cobertura do corpus — mapa de implementação ponta a ponta

> Atualizado em 2026-12-02. Estados: **feito** (em `develop` ou PR aberto), **host** (corre no host/CI por desenho — RNF-03; o engine só compara hashes), **eval** (hipótese ou estatística que roda no eval, não é código do engine), **a fazer** (engine-side, em fila). O artefato do corpus (claude.ai) espelha este mapa.

## Alavancas "implementar já" (as 10 prioritárias do artefato)

| # | Alavanca | Estado | Onde |
|---|---|---|---|
| 1 | Evidência fora do alcance do agente | **feito** (parte engine) + **host** | `oracle:hidden-git` (PR #90). Re-grade em checkout limpo e âncora externa da cadeia = host (RNF-03). |
| 2 | `oracle:tamper` ampliado + quarentena | **feito** | Padrões de bypass (PR #88). Quarentena: execução com `oracle:tamper` não alimenta memória/semente/`integrate` (03-4, PR #93). |
| 3 | Orçamento que impõe | **feito** | F1-ORC na 1.9.4 (`budget-guard.js`). |
| 4 | Plano de controle + cadeia de suprimentos | **feito** | F6 (PR #86), `deps:verify` (PR #89), lockfile `context:lockfile`/`context:mcp-version` (08-6). Remoção de texto oculto no `start` (09-2, PR #92). |
| 5 | Frescor por hash | **feito** | `context:fresh` e `stateId` já existem (spec 007). Experience-rot: memória envelhece quando muda o hash de `tools/list`/catálogo (06-3, PR #93). |
| 6 | Saída honesta | **feito** | Abort tipado e `next` com saída honesta (spec 007 B3/B5). `escalations` no receipt (F6, receipt 1.4): lista tipada de abortos e escalonamentos por streak, sem veredito agregado. |
| 7 | Estatística do eval | **eval** | pass^k variância exata, decisão pareada, falsa evolução = `tools/stats.mjs` do repositório do eval, não o engine. |
| 8 | Receipt mais útil | **feito** | Receipt 1.4 (turns, cacheReadRatio, failedAttemptCost) na 1.9.4; export OTel GenAI (PR #87); `receipt evidence` liga a aprovação do merge ao `stateId` (05-3). |
| 9 | Superfície e prefixo MCP | **feito** | Prefixo byte-estável (CA-10), orçamento do `tools/list` (CA-11) e lint das 8 descrições (curtas, com "quando usar") já em `tests/mcp-prefix.test.js`. |
| 10 | Paralelismo conservador | **feito** (spec 007 C2) | `integrate`, dono exclusivo por arquivo, semáforo. Agente único por padrão já é o desenho. |

## Esperas, resiliência e formato (lacunas desta sessão)

| Alavanca | Estado | Onde |
|---|---|---|
| F8b cliente HTTP resiliente (retry/backoff, ETag) | **feito** | PR #84. |
| F8 esperas sem polling (`scm wait`) | **feito** | PR #85. |
| Superfície REST + idempotência (ADR 0013) | **proposta** | ADR 0013 (umbrella), decisão de edição do mantenedor. |
| F9 formato/compressão de saída medido no custo total | **a fazer** ([eval]) | Compressão determinística keep/strip da saída, medida no eval antes de virar padrão. |

## Fases seguintes da spec 008

- **F2 — prova fora do alcance do agente:** engine faz `oracle:hidden-git` (feito) e a comparação de hash; registro externo de tool calls, âncora da cabeça da cadeia e re-grade em checkout limpo são **host** (RNF-03).
- **F3 — grader fora do processo:** `oracle:hidden-git` feito; re-grade pelo host = **host**; `oracle:tamper` ampliado feito.
- **F4 — estatística do eval/evolve:** **eval** (repositório do eval).
- **F6 — plano de controle e cadeia:** F6 e `deps:verify` feitos; lockfile e texto oculto = a fazer.
- **F7 — juiz LLM nunca é gate:** **satisfeito por desenho** — o engine não tem juiz LLM; nenhum caminho de `accept`/merge usa score agregado. Invariante fixada por teste de guarda em `tests/judge-never-gate.test.js` (CA-F7): o veredito sai só da severidade dos gaps (`statusFromGaps`).

## Engine-side: tudo entregue

Todas as alavancas engine-side do artefato estão em `develop` ou em PR aberto:

1. Texto oculto removido do `start` (09-2) — `trace-input`, PR #92.
2. Lockfile SHA-256 da config emitida + `context:mcp-version` (08-6) — PR #94.
3. Evidência de merge no receipt: `receipt evidence` liga quem aprovou ao `stateId` (05-3).
4. Experience-rot: memória envelhece quando muda o hash de `tools/list` (06-3) — PR #93.
5. Quarentena: execução com `oracle:tamper` não alimenta memória/semente/`integrate` (03-4) — PR #93.
6. Saída honesta: `escalations` no receipt (F6) — lista tipada de abortos e escalonamentos por streak.
7. Juiz nunca é gate (F7): guarda `tests/judge-never-gate.test.js` (CA-F7); lint das 8 descrições MCP (alavanca 9) já em `tests/mcp-prefix.test.js`.

Fora do engine por desenho: F9 (compressão de saída) é hipótese **[eval]** — medida no eval antes de virar padrão, não é código do engine; re-grade, registro externo e âncora de cadeia são **host** (RNF-03); a estatística do eval é **[eval]**.
