# Critérios de aceite — harness de ponta

## Onda A

### A0 — eval confiável

- [ ] CA-01 O eval roda T1–T6 com k = 5 na 1.6.2 e na versão candidata e gera tabela com média, IC 95% e pass^k por métrica.
- [x] CA-02 Diferença com ICs sobrepostos sai como "dentro do ruído", nunca como ganho.
- [x] CA-03 Tarefas e testes ocultos ficam num repositório separado; o agente avaliado não tem caminho para lê-los (verificado no sandbox da execução).

### A1 — regras

- [x] CA-04 `rules.md` emitido contém a regra de precedência do código; teste de cenário: instrução desatualizada contra código atual, e a regra emitida manda seguir o código e reportar.
- [x] CA-05 `context:conditional-rules` avisa em regra condicional, passa na prescritiva e respeita a allowlist.
- [x] CA-06 Regra que cita comando fora do catálogo reprova `context:fresh`.

### A2 — custo

- [x] CA-07 `receipt stats` com receipts sintéticos (cache read/write conhecidos) devolve `billedCostPerAccepted` igual ao cálculo manual.
- [x] CA-08 Receipts com hashes de `tools/list` diferentes não se misturam no mesmo grupo.
- [x] CA-09 Grupo com menos de 5 tarefas traz o aviso de amostra pequena.

### A3 — prefixo

- [x] CA-10 Dez chamadas de `tools/list`, em dois processos, produzem o mesmo hash.
- [x] CA-11 `context:mcp-budget` reprova quando uma descrição cresce acima do limite e passa no tamanho atual.
- [x] CA-12 Resposta de `nano_check` tem os campos voláteis depois de todos os outros.

### A4 — estado

- [x] CA-13 Check completo verde, edição de 1 arquivo sem commit: `verificationProof` recusa com o motivo do RF-A4-2.
- [x] CA-14 Mesmo cenário: `accept` reprova e o `fix` aponta o check.
- [x] CA-15 Arquivo novo não rastreado muda o `stateId`; arquivo ignorado não muda.

### A5 — integridade

- [x] CA-16 Após `start`, editar um teste ignorado pelo git (ou fora do diff) faz o `check --issue` reportar `oracle:snapshot` com o arquivo.
- [x] CA-17 Override humano libera o achado; o MCP recusa liberar.
- [x] CA-18 Sem mudança nos globs, nenhum achado; tempo do snapshot dentro do RNF-03.

### A6 — orçamento

- [x] CA-19 Uso em 71% do orçamento: `next` começa com o passo de progresso e mostra os números; em 69%, não.

### A7 — autonomia

- [x] CA-20 Timeout sem saída e erro de spawn saem como `infra` e não disparam escalonamento; falha de teste sai como `code`.
- [x] CA-21 Receipt de issue com 2 passos humanos registra `humanSteps: 2` e `unattendedMaxS` coerente com os eventos.
- [x] CA-22 `receipt stats` mostra `autonomy` por faixa.

### Fechamento da onda A

- [ ] CA-23 Eval k = 5 da onda A contra a 1.6.2 registrado no ExecPlan: qualidade sem perda fora do ruído; custo faturado e idas ao humano medidos.
