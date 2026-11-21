# Critérios de aceite — harness econômico para modelos pequenos

## Alavanca 1 — `next` + saída compacta

- [ ] CA-01 Toda resposta MCP é JSON compacto; teste garante ausência de indentação no `text`.
- [ ] CA-02 `nano_doctor` e `nano_overview` em `concise` reduzem ≥ 25% os bytes vs baseline Community 1.5.0 no próprio repo (medição registrada no ExecPlan).
- [ ] CA-03 `detail: "full"` contém todas as chaves da saída 1.5.0 (teste de superset).
- [ ] CA-04 As 5 tools de fluxo devolvem `next` conforme a tabela de transição; teste por linha da tabela, nas faixas `trivial` e `standard`.
- [ ] CA-05 Um agente que encadeia só `next[0]` a partir de `nano_start` chega a `nano_generate_receipt` sem chamada fora de ordem (teste de simulação determinístico, sem LLM).
- [ ] CA-06 `next` nunca contém ação vetada por `permissions.yml` (teste com permissão negada).

## Alavanca 2 — custo por tarefa aceita

- [ ] CA-07 Com adapter `file`, o receipt traz `usage` idêntico ao `.nano/usage.json` (normalizado).
- [ ] CA-08 Com adapter `transcript-jsonl` e fixture de transcript, `usage` soma tokens/turnos/tool calls corretamente; o receipt não contém nenhum trecho de conteúdo da fixture (teste de vazamento por substring).
- [ ] CA-09 Sem adapter: `usage: null` + `usageReason`; receipt continua `passed`.
- [ ] CA-10 Com `pricing.yml`, custo bate com cálculo manual da fixture (tolerância 1e-6); modelo sem preço gera `cost: null` + aviso.
- [ ] CA-11 `receipt stats` agrega por issue aceita, faixa e modelo; issue sem `accept` passado fica fora; receipts 1.0 contados como "sem uso".
- [ ] CA-12 Nenhum dado de `usage` sai da máquina: `tests/network-egress.test.js` verde e nenhuma URL nova em `src/`.
- [ ] CA-13 `receipt stats` sobre 1.000 receipts sintéticos em < 2 s.

## Alavanca 3 — cerimônia proporcional

- [ ] CA-14 Issue sem `tier` assume `standard`; label `tier:trivial` e campo `tier` são reconhecidos.
- [ ] CA-15 Faixa `trivial`: check + receipt bastam; `accept` não exige spec, card nem DoR além do id.
- [ ] CA-16 Diff de 4 arquivos em issue `trivial` → `accept` reprova com `tier-underdeclared` e `minimum: "standard"`.
- [ ] CA-17 Diff tocando `schemas/**` em `trivial` → reprova mesmo com 1 arquivo e 2 linhas.
- [ ] CA-18 Rebaixar faixa exige override humano registrado; sem override, `nano_start` mantém a faixa original.
- [ ] CA-19 `init` emite `ceremony.yml` com defaults; `sync` propõe o arquivo em projeto existente.

## Emendas do blueprint — correção, orçamento, escalonamento

- [ ] CA-25 Todo gate reprovado em `nano_run_check` traz `fix` com 1–3 linhas, sem stdout cru (teste por gate).
- [ ] CA-26 Com `usage` acima do `budget` da faixa, `next` pede humano (`tool: null`); sem `usage`, o orçamento não é avaliado.
- [ ] CA-27 Três falhas seguidas do mesmo gate geram a dica de escalonamento; o texto não contém nome de modelo nem de fornecedor (gate de neutralidade).
- [ ] CA-28 Terceira rodada de CI numa tarefa com `ci_rounds: 2` leva a `next` humano.
- [ ] CA-29 `receipt stats` soma todas as tentativas da issue (inclusive falhas e candidatas descartadas) e reporta mediana e p90 por modelo; nenhuma média no payload.

## Alavanca 4 — oráculo à prova de trapaça

- [ ] CA-30 `oracle:tamper` reprova cada caso, um teste por `kind`: teste apagado, caso esvaziado, `skip`/`only`/`xfail` adicionado (JS e Python), `min_coverage` rebaixado, policy editada, comando de teste trocado.
- [ ] CA-31 Override humano registrado libera só o achado coberto; outro achado no mesmo diff continua reprovando.
- [ ] CA-32 Com `best_of_n: 3` na faixa, `next` do `start` sugere 3 candidatos e `nano_rank_candidates`.

## Consolidação de tools

- [ ] CA-33 `tools/list` com ~8 tools de alto nível, argumentos em enum, aliases das tools antigas por uma minor; `parity` verde.

## Transversal

- [ ] CA-20 Paridade CLI+MCP para todos os parâmetros novos (teste `parity`).
- [ ] CA-21 Gate de neutralidade verde: nenhum host/fornecedor/preço no core.
- [ ] CA-22 Texto adicional nas regras/skill emitidas ≤ 400 caracteres (teste mede).
- [ ] CA-23 Suíte, coverage e gates verdes sem relaxar thresholds (inclui `language-gate` e `package-gate`).
- [ ] CA-24 Com `require_verification_proof` ligado, `next` do check verde só com `skipProjectCommands` pede o check completo, em qualquer faixa; com a prova presente, segue para `accept` (ou `receipt` em `trivial`).
