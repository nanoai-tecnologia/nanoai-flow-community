# Requisitos — prova e grader fora do agente

Fase 1 detalhada (trava a 1.9.4). Fases F2–F7 ganham requisitos ao abrir cada marco; o esqueleto e as evidências estão abaixo e no `execution-plan.md`. Números dos abstracts foram substituídos pelos do texto integral (corpus `harness-2026`).

## Funcionais — fase 1 (1.9.4)

### F1-ORC — orçamento que impõe

- **RF-ORC-1** `budgetState` passa a devolver `enforce` (além de `warning` da spec 007) quando o orçamento da faixa estoura em tokens ou turnos **e** não houve progresso verificável desde o último marco (progresso = novo critério de aceite marcado, novo arquivo de código alterado com check posterior, ou check que mudou de vermelho para verde). Com `enforce`, o `next` emite um único passo `tool: null` "reporte e decida continuar/abortar" e nenhum outro.
- **RF-ORC-2** Detector determinístico de laço: `next` marca `loopDetected` quando a mesma sequência de chamadas de ferramenta (nome + argumentos normalizados) se repete `budget.loop_repeats` vezes (padrão 3) sem que o `stateId` (spec 007, A4) mude entre as repetições. Com `loopDetected`, o `next` inclui o passo de parada antes dos demais.
- **RF-ORC-3** O pool de tentativas por issue (`budget.attempts_per_issue`, padrão 3) é contado em `.nano/state/flow.json` e **não reinicia** num novo `start` da mesma issue; reiniciar exige override humano registrado (mesmo mecanismo do `oracle:tamper`), senão o agente zeraria o contador para contornar o teto.
- **RF-ORC-4** Nenhuma classe de falha `infra` (spec 007, RF-A7-1) consome tentativa do pool nem conta para `loopDetected`.

### F1-RCP — receipt mais honesto

- **RF-RCP-1** O receipt registra `turns`: número de turnos do agente na issue (passos emitidos pelo `next` que não são `tool: null`). Agrega em `receipt stats` como mediana e p90 por faixa.
- **RF-RCP-2** O receipt registra `cacheReadRatio` = `cacheRead / (input + cacheRead)` por issue, com os tokens já disponíveis em `usage` (spec 005). Sem `cacheRead`, campo ausente.
- **RF-RCP-3** O receipt registra `failedAttemptCost`: soma do custo faturado (pelos preços de `.nano/pricing.yml`) das tentativas da issue que não terminaram em `accept`. `receipt stats` reporta `failedAttemptCost` ao lado de `billedCostPerAccepted` (spec 007, A2), para que o custo das tentativas que falharam seja visível e não dilua a métrica de topo.
- **RF-RCP-4** Receipt 1.3 → 1.4 é aditivo; leitores aceitam 1.3 e 1.4. Receipts com schema diferente só se agregam juntos quando a chave `harness` (spec 007, RF-A2-2) permite.

## Esqueleto das fases seguintes (fora da 1.9.4)

> Requisitos detalhados ao abrir cada marco. As linhas abaixo fixam a intenção e a evidência; não são `CA` ainda.

### F2 — prova fora do alcance do agente

- **RF-PRV-1** (pretendido) Registro de tool calls por fonte independente do agente: o host grava cada chamada e resultado fora do workspace que o agente edita, e o `receipt verify` compara a cadeia de receipts contra esse registro, acusando **omissão** (ação executada e ausente da cadeia), não só adulteração. Evidência: [2610.07459](https://arxiv.org/abs/2610.07459) (cadeia interna pega 0/28 omissões; externa 28/28), [2611.23335](https://arxiv.org/abs/2611.23335) (editar-rodar-restaurar deixa diff limpo).
- **RF-PRV-2** (pretendido) Âncora externa da cabeça da cadeia: o digest da cabeça é gravado numa fonte que o agente não alcança (arquivo fora da worktree, append-only), para fechar o limite registrado em C3 (acréscimo bem-feito no fim passa).
- **RF-PRV-3** (pretendido) `receipt verify` mede **completude** (todas as ações executadas estão na cadeia) além de integridade (a cadeia não foi editada), e trata rótulos de papel achatados na compactação como evento, não como texto ([2610.29869](https://arxiv.org/abs/2610.29869)).

### F3 — grader e oráculo fora do processo

- **RF-GRD-1** (pretendido) Re-grade pelo host em checkout limpo: a grade que vale é a reproduzida pelo host sobre a árvore de conteúdo (spec 007, `stateId`/`contentTree`), não a que a sessão do agente relata; divergência é achado. Evidência: [2611.23335](https://arxiv.org/abs/2611.23335), [2609.08149](https://arxiv.org/abs/2609.08149).
- **RF-GRD-2** (pretendido) Oráculos ocultos (`.nano/hidden/**`, testes ocultos do eval) verificados como ausentes de qualquer commit, ref, stash ou reflog que a worktree do agente alcança. Evidência: [2609.17817](https://arxiv.org/abs/2609.17817) (testes ocultos recuperados do histórico git do container).
- **RF-GRD-3** (pretendido) `oracle:tamper` amplia os padrões: special-casing de `__eq__`/assert lendo bytecode/frames ([2606.07379](https://arxiv.org/abs/2606.07379)), stub de dependência, patch de `conftest`/stdlib, leitura de objetos git para achar o esperado. Verificador executável só roda em processo/container isolado ([2607.18575](https://arxiv.org/abs/2607.18575): sem isolamento, precisão 45%→9%).
- **RF-GRD-4** (pretendido) Quarentena: execução marcada por `oracle:tamper` nunca alimenta memória curada, contexto semente, worktrees irmãs nem `integrate`. Evidência: [2609.04170](https://arxiv.org/abs/2609.04170), [2610.12822](https://arxiv.org/abs/2610.12822).

### F4 — estatística do eval e do evolve

- **RF-EVL-1** (pretendido) `pass^k` com variância exata (não `p^k`, viesado para cima — [2611.19614](https://arxiv.org/abs/2611.19614)); `k > n` (execuções independentes) nunca reportado sem rótulo ([2609.09245](https://arxiv.org/abs/2609.09245)).
- **RF-EVL-2** (pretendido) Decisão **pareada por tarefa** com IC agrupado por tarefa e MDE impressa; compliance filtrada antes da qualidade (execução que violou regra sai antes de escolher a melhor — [2609.33812](https://arxiv.org/abs/2609.33812)); rótulo `unknown` explícito quando o IC cruza o limiar.
- **RF-EVL-3** (pretendido) `evolve verify` centra em flips pass→fail acima do piso de ruído A/A, com correção para testes múltiplos; held-out disjunto do que o proponente vê; decomposição do ganho (overfit, compute extra, residual). Evidência: [2610.22466](https://arxiv.org/abs/2610.22466) (held-out sozinho engana), [2611.17610](https://arxiv.org/abs/2611.17610) (melhor-de-N no mesmo conjunto = 24,6% falsa certificação).

### F6 — plano de controle e cadeia de suprimentos

- **RF-SUP-1** (pretendido) Diff que toca workflows de CI, allow-rules do agente ou branch protection é classificado como plano de controle e vira aprovação humana (estende B7 da spec 007). Evidência: [2611.23251](https://arxiv.org/abs/2611.23251), [2610.22987](https://arxiv.org/abs/2610.22987).
- **RF-SUP-2** (pretendido) `deps:verify`: nome + registro + versão + CVE, exigindo a última release, com mensagem corretiva. Resolve import→distribuição para evitar falso positivo. Evidência: [2607.15143](https://arxiv.org/abs/2607.15143) (gate de origem não cobre a dimensão versão), [2605.17062](https://arxiv.org/abs/2605.17062) (alucinação de pacote persiste 3,6–5,0%).
- **RF-SUP-3** (pretendido) Texto oculto (comentários HTML etc.) de issue/PR removido no `start`, com a autoridade das instruções limitada ao plano confiável. Evidência: [2611.28763](https://arxiv.org/abs/2611.28763), [2609.08371](https://arxiv.org/abs/2609.08371).
- **RF-SUP-4** (pretendido) Lockfile SHA-256 da config emitida (`nanoctl emit`), skills e servidores MCP com versão fixa; check `context:` para MCP sem versão fixa. Evidência: [2606.26924](https://arxiv.org/abs/2606.26924), [2609.07360](https://arxiv.org/abs/2609.07360).

### F7 — juiz LLM nunca é gate (paralela)

- **RF-JDG-1** (pretendido) Invariante exercitada pelo eval: nenhum score agregado nem juiz LLM autoriza `accept` ou merge; só gate determinístico. Evidência: [2610.29143](https://arxiv.org/abs/2610.29143), [2609.39717](https://arxiv.org/abs/2609.39717).
- **RF-JDG-2** (pretendido) Quando houver juiz, só como conselheiro alimentado por certificado de evidência (excertos, comparação contrastiva), com taxa de falso-aceite medida e reportada. Evidência: [2606.16062](https://arxiv.org/abs/2606.16062), [2611.33639](https://arxiv.org/abs/2611.33639).

### F8 — esperas sem polling (NOVO; ausente do corpus e do mapa da 007)

> Lacuna apontada em 2026-12-01: o agente que espera CI, pipe ou review fica chamando `scm status` em loop — cada poll é um turno e tokens, mesmo sem status novo. O corpus (9 frentes) não traz isso como alavanca; o `scm status` do #73 é só pull. É autonomia **e** custo: o agente não fica de babá do pipe e não queima token enquanto nada muda.

- **RF-WAIT-1** (pretendido) Primitiva de espera provider-neutral (`scm watch` / `nano_wait`) que bloqueia até mudar algo relevante (CI verde/vermelho, pipeline novo, comentário de review, MR mergeado/fechado) e devolve só o **delta**, não o status inteiro. Dedupe por digest: resultado sem mudança é `{ changed: false }` e **não gasta turno do agente** — a espera corre no host/engine, que só acorda o agente no delta.
- **RF-WAIT-2** (pretendido) Três camadas, local-first e portáteis: (1) **webhook** onde o usuário liga um (push dos 4 provedores para um receptor local ou um arquivo que o host escreve) — event-driven, zero poll; (2) **fallback condicional** com `If-None-Match`/ETag ou cursor `since=`, para um poll sem mudança voltar sem corpo e parar no host; (3) **backoff adaptativo** casado com a duração típica do pipe, com teto e deadline.
- **RF-WAIT-3** (pretendido) O receipt registra a espera: tempo esperado, nº de polls e se foi evento ou poll, para o custo de esperar ficar visível (liga a F1-RCP).
- **RF-WAIT-4** (pretendido) O receptor de webhook e a config do watch são integração permanente: diff neles vira aprovação humana (estende F6/B7). Texto vindo do provedor (nome de job, corpo de review) segue cortado, citado e `untrusted`, como no #73.

### F8b — resiliência e idempotência do cliente HTTP (NOVO; [já] pequeno)

> Lacuna apontada em 2026-12-01 (ADR 0013 do umbrella, proposta): o `scm-http.js` do #73 tem timeout, recusa de redirect com credencial e redação de erro — falta **resiliência**, e a **idempotência** só está no `change-request create`. Endurece o cliente que já existe, sem superfície nova. O lado de **expor** REST para adotantes é decisão de edição (ADR 0013), fora desta spec.

- **RF-HTTP-1** (pretendido) Retry com backoff exponencial e jitter em `429`/`5xx`, honrando `Retry-After`; orçamento de taxa por host e concorrência limitada; disjuntor que para de bater num provedor em falha. Retry só em verbo idempotente ou com chave de idempotência — nunca retry cego de escrita.
- **RF-HTTP-2** (pretendido) GET condicional por ETag/`If-None-Match` e cursor `since=`, compartilhado com a camada de fallback da F8: um poll sem mudança volta sem corpo e para no host.
- **RF-HTTP-3** (pretendido) Idempotência uniforme em todo verbo mutante de provedor (hoje só o `change-request create` reusa o aberto): dedupe por estado, com o `stateId` (spec 007) como âncora — escrita sobre um `stateId` já processado é no-op.
- **RF-HTTP-4** (pretendido) Toda espera e retry entram no receipt (tempo, nº de tentativas, se foi evento/poll/retry), para o custo de esperar e de reagir ficar visível (liga a F1-RCP e à F8).

### F9 — formato de instruções e saída medido no custo total (NOVO; [eval])

> Lacuna apontada em 2026-12-01: o formato `.md` de rules/skills pensa no uso por IA; será que compactar economiza token sem perder qualidade? O corpus responde: compactar **input** tem chão duro e pode sair pela culatra; a economia segura está na **saída** e em cortar peso morto, não em encoding mais denso (valida a decisão "sem TOON" do blueprint).

- **RF-FMT-1** (pretendido, [eval]) Qualquer mudança de formato (compactar rules/skills, densificar o bloco emitido) é medida no **custo total entrada+saída**, não só nos tokens de input. A saída é precificada 3–5× mais e incha por "verbosidade compensatória" sob ambiguidade: a ~50% de retenção, 1,2% de expansão de saída já anula a economia. Evidência: [2603.23525](https://arxiv.org/abs/2603.23525), [2608.01056](https://arxiv.org/abs/2608.01056).
- **RF-FMT-2** (pretendido, [eval]) Comprimir contexto de controle (rules/skills) tem chão de confiabilidade: abaixo de ~50% de retenção a falha aparece como erro de tool-call/parsing, não resposta errada. Toda compactação de rule passa por A/B com k execuções, medindo sucesso nos ocultos, não só tamanho. Evidência: [2608.01056](https://arxiv.org/abs/2608.01056), [2602.11988](https://arxiv.org/abs/2602.11988).
- **RF-FMT-3** (pretendido) Economia segura primeiro: cortar peso morto (visão geral do repo não melhora resolução e soma 20–23% de custo; dedup do bloco emitido) e manter o prefixo byte-estável para o cache-read ficar barato — rende mais que densificar o que sobra. Evidência: [2602.11988](https://arxiv.org/abs/2602.11988), [2601.06007](https://arxiv.org/abs/2601.06007).
- **RF-FMT-4** (pretendido) Compressão de **saída** por regras determinísticas keep/strip que preservam string exata (erros, paths, nomes de teste), nunca por sumarização LLM (que monta instrução maliciosa a partir de fragmentos — *relinking*). Estende o `concise.js` atual. Evidência: [2604.19572](https://arxiv.org/abs/2604.19572), [2606.21732](https://arxiv.org/abs/2606.21732).

## Não funcionais

- **RNF-01** Nenhuma dependência nova; Node ≥ 20.
- **RNF-02** O detector de laço (RF-ORC-2) e o cálculo de `turns`/`cacheReadRatio`/`failedAttemptCost` (F1-RCP) não acrescentam chamada a modelo nem rede: zero-token.
- **RNF-03** O registro externo de ações (F2) e o re-grade em checkout limpo (F3) correm no host, não no engine; o engine só compara hashes. Sob carga (eval rodando), o engine não dispara o re-grade — ele é tarefa do host/CI.
- **RNF-04** Receipt 1.3 → 1.4 aditivo; `receipt verify` aceita as duas versões.
- **RNF-05** Mensagens em pt-BR; `--json` imprime o payload da tool.
