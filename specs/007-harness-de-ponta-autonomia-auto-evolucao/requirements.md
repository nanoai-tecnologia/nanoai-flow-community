# Requisitos — harness de ponta

Onda A detalhada; ondas B e C ganham requisitos ao abrir cada marco (ver `execution-plan.md`).

## Funcionais — onda A

### A0 — eval confiável

- **RF-A0-1** O eval de versões roda k execuções por par tarefa×versão (padrão k = 5, mínimo 3) e reporta, por métrica (sucesso nos testes ocultos, tempo, tokens, custo faturado): média, IC 95% e pass^k.
- **RF-A0-2** Diferença entre versões só é reportada como ganho ou perda quando os ICs não se sobrepõem; caso contrário, "dentro do ruído".
- **RF-A0-3** O eval vive num repositório próprio, fora do escopo editável do agente que trabalha na Community (tarefas, testes ocultos e oráculos não podem ser lidos nem editados por quem é avaliado). A criação do repositório é humana.
- **RF-A0-4** Cada execução registra versão do engine, modelo, esforço, hash das regras emitidas e de `tools/list` (manifesto do harness, RF-A2-2), duração, tokens por tipo e resultado.

### A1 — regras que o agente segue

- **RF-A1-1** `rules.md` ganha, como regra numerada, a precedência: quando instrução e código divergem, o código existente e os testes prevalecem e a divergência é reportada.
- **RF-A1-2** Gate `context:conditional-rules` (aviso, não falha) sinaliza, nas regras emitidas, item de lista cuja ação depende de condição escrita ("se", "quando", "caso", "if", "when") sem a forma prescritiva ("Sempre…", "Nunca…", "Antes de X, faça Y"). Allowlist em `quality.yml` (`context_budget.conditional_allow`).
- **RF-A1-3** O gate `context:fresh` existente passa a cobrir comandos citados nas regras: comando citado que não existe no catálogo reprova.

### A2 — custo honesto

- **RF-A2-1** `receipt stats` traz no topo `billedCostPerAccepted` (mediana e p90), calculado com `input`, `output`, `cacheRead` e `cacheWrite` pelos preços de `.nano/pricing.yml`; sem preço, `null` com motivo e o total de tokens por tipo.
- **RF-A2-2** Todo receipt carrega `harness`: versão do engine, edição, hash de `tools/list`, hash das regras emitidas, gates ativos e faixa. Receipts com manifestos diferentes nunca são agregados juntos sem a chave `harness` no agrupamento.
- **RF-A2-3** `stats` reporta dispersão (p25, p75 e coeficiente de variação) e avisa quando há menos de 5 tarefas no grupo.
- **RF-A2-4** Com adapter que forneça horário por turno, o receipt marca `coldCacheGaps`: pausas acima de `usage.cache_ttl_seconds` (padrão 300). Sem horário, campo ausente.

### A3 — prefixo estável

- **RF-A3-1** `tools/list` é byte-idêntico entre chamadas, entre processos e entre edições do mesmo nível de oferta (teste por hash).
- **RF-A3-2** Gate `context:mcp-budget` reprova `tools/list` acima de `context_budget.mcp_bytes` (padrão 8.540, o tamanho da 1.6.2). Aumentar o limite é mudança de policy (humana).
- **RF-A3-3** Respostas das tools serializam chaves em ordem estável e põem campos voláteis (`at`, `ms`, `durationMs`, `queuedMs`, `timeoutExtendedS`) no fim do objeto.
- **RF-A3-4** Descrição de cada tool no formato propósito + quando usar, sem exemplos longos; o gate do RF-A3-2 mede o total.

### A4 — prova amarrada ao estado

- **RF-A4-1** `stateId` = hash de `HEAD` + `git diff --binary HEAD` + conteúdo dos arquivos não rastreados e não ignorados. Calculado pelo `check` e gravado no receipt.
- **RF-A4-2** `verificationProof` aceita só receipt cujo `stateId` é igual ao atual; diferente, motivo "a árvore mudou depois do último check completo".
- **RF-A4-3** `accept` reprova quando há edição depois do último check (o `stateId` do último check difere do atual), com `fix` apontando o check a rodar. Revisão pós-eval (2026-11-25, aval humano): depois de um check completo verde que não reescreveu a árvore, o `accept` compara a árvore de conteúdo (`lastCheck.contentTree`). Não reprova quando o conteúdo é o mesmo (commit do que o check viu) nem quando o diff só marca critérios (checkbox em `acceptance-criteria.md`/work item, `checked` em `trace-input.json`) ou move o card da issue (`column`, `columnHistory`, `assignees`); nesse caso o `accept` roda o trace de novo e reprova se ele reprovar. O `verificationProof` (RF-A4-2) segue pelo `stateId`.

### A5 — integridade além do diff

- **RF-A5-1** `start` grava em `.nano/state/integrity.json` (fora do git) o hash de cada arquivo dos oráculos: globs de teste do catálogo, configs de teste/coverage, `.nano/policies/**`, `.nano/permissions.yml`, `.nano/commands.yml`. Por issue.
- **RF-A5-2** `check` e `accept` com `--issue` comparam o snapshot e reportam `oracle:snapshot` com a lista de arquivos alterados, removidos ou criados nos globs, inclusive fora do git e em arquivo ignorado.
- **RF-A5-3** O achado só é liberado por override humano por achado e issue (mesmo mecanismo do `oracle:tamper`); o MCP não libera.
- **RF-A5-4** (2026-11-27, decisão humana pela autonomia) Teste existente no escopo da issue pode mudar sem humano e não é achado do `oracle:snapshot`. Está no escopo o teste que:
  - aparece no diff da tarefa, para o `oracle:tamper` julgar afrouxamento;
  - e foi listado em `files` da issue no `start`, ou alcança pelo grafo de imports o código que o diff muda.

  O escopo do `start` fica no snapshot, coberto pelo espelho; um `files` acrescentado depois não o amplia. Teste ignorado pelo git, config de teste, runner e contrato seguem congelados. Diante de `oracle:snapshot` ou `oracle:tamper`, o `next` manda o agente reverter, nunca pedir humano primeiro; o override humano fica para mudança intencional fora do escopo.

### A6 — orçamento antes de estourar

- **RF-A6-1** `budgetState` devolve `warning` ao passar de `budget.warn_pct` (padrão 70) do orçamento da faixa em tokens ou turnos.
- **RF-A6-2** Com `warning`, o `next` inclui um passo "reporte progresso e decida continuar" antes dos demais, com os números (`tokens 70.000/100.000`).

### A7 — autonomia medida

- **RF-A7-1** Toda falha de comando no receipt recebe `failureClass: infra | code`. `infra`: timeout sem saída, erro de spawn, falta de espaço, rede, vaga do semáforo esgotada. Falha `infra` não conta para `escalate_after`.
- **RF-A7-2** O receipt registra `autonomy`: `humanSteps` (passos `tool: null` emitidos pelo `next` na issue), `unattendedMaxS` (maior intervalo entre passos humanos), `gateFailures` (por gate) e `checks` (quantidade de checks na issue).
- **RF-A7-3** `receipt stats` agrega `autonomy` por faixa (mediana e p90).

## Não funcionais

- **RNF-01** Nenhuma dependência nova; Node ≥ 20.
- **RNF-02** `stateId` em repositório de 10 mil arquivos sem mudança local: < 300 ms.
- **RNF-03** Snapshot de integridade (A5) em repositório de 2 mil arquivos de teste: < 500 ms.
- **RNF-04** Paridade CLI + MCP para todo campo novo.
- **RNF-05** Campos novos do receipt são aditivos (receipt 1.1 continua legível; versão sobe para 1.2).
- **RNF-06** Mensagens em pt-BR; código e comentários em en-US.
