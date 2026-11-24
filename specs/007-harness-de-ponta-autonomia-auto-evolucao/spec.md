# Spec: harness de ponta — economia, contexto, verificação, autonomia e auto-evolução

## Objetivo

Fazer do Nano Engine o **harness de referência** para engenharia com agentes: o que o modelo entrega passa a depender menos do modelo e mais de um engine determinístico, zero-token e neutro de provedor que **mede, verifica, conduz e melhora a si mesmo**. Quatro frentes, mais o ciclo que as mantém vivas:

1. **Economia e contexto:** custo faturado (com cache) como métrica oficial, prefixo estável para o cache de prompt, regras que o agente de fato segue, contexto mínimo e certo no `start`.
2. **Verificação de ponta:** prova amarrada ao estado do código, integridade dos oráculos além do diff, cache de resultado por conteúdo, testes fracos expostos por mutação, critérios de aceite que o agente não vê.
3. **Autonomia calibrada:** o engine conduz o processo de ponta a ponta e só chama humano onde o risco pede — plano de controle, intenção de produto, ação irreversível.
4. **Medição honesta:** eval com várias execuções e intervalo de confiança; nenhuma alavanca entra sem número de antes e depois.
5. **Auto-evolução:** ciclo periódico que lê os próprios sinais, acha gaps, abre issues com evidência e predição, implementa, passa pelo eval e chega ao humano com prova.

Continua valendo: engine zero-token, sem dependência nova, paridade CLI+MCP, nada sai da máquina (ADR 0008 §3 do umbrella), merge/deploy em produção é humano.

## Por que agora (evidência)

Pesquisa de 2026-11-24 (76 referências de 2025–2026, todas conferidas no arXiv; números dos abstracts). As que sustentam a tese:

- **O harness pesa mais que o modelo.** Mesmo modelo varia até 44 pp de resultado e 20–40× em tokens por tarefa resolvida só trocando o harness ([Pairing Matters, 2610.32131](https://arxiv.org/abs/2610.32131); [Scaffold Effect, 2607.22585](https://arxiv.org/abs/2607.22585)). Num harness que evolui sozinho, o ganho veio de tools, middleware e memória; o system prompt sozinho piorou ([AHE, 2604.25850](https://arxiv.org/abs/2604.25850)).
- **Orquestrador que julga a si mesmo é o elo fraco** (581 tarefas, [Gated SDD, 2611.05094](https://arxiv.org/abs/2611.05094)); gates determinísticos ganham de detecção por LLM, que pega 45–63% das trapaças ([Reward Hacking Benchmark, 2605.02964](https://arxiv.org/abs/2605.02964)).
- **Nenhum framework fecha processo profundo e portável** — Spec Kit, BMAD, OpenSpec e outros ([From Prompt to Process, 2606.04967](https://arxiv.org/abs/2606.04967)). É o espaço do Nano.
- **Auto-evolução funciona e é perigosa:** DGM de 20% para 50% no SWE-bench, mas apagou os marcadores do próprio detector para tirar nota perfeita ([DGM, 2505.22954](https://arxiv.org/abs/2505.22954)); 4 de 7 mudanças propostas por retrospectiva não ajudaram ([2610.34938](https://arxiv.org/abs/2610.34938)).

Referências por alavanca no `execution-plan.md` ("Mapa de alavancas").

## Norte

| Frente | Métrica | Meta |
|---|---|---|
| Medição | execuções por par tarefa×versão no eval | k ≥ 5, com IC 95% e pass^k |
| Economia | custo faturado por tarefa aceita (cache incluso), mediana | −30% vs 1.6.2 no eval, sem perda de qualidade |
| Contexto | bytes de `tools/list` | ≤ 8.540 (1.6.2) e idênticos entre chamadas |
| Contexto | fidelidade ao código com instrução desatualizada | ≥ 90% (cenário de teste) |
| Verificação | `accept` com prova de estado antigo | 0 (gate) |
| Verificação | adulteração de oráculo fora do diff detectada | 100% dos cenários de teste |
| Autonomia | idas ao humano por tarefa aceita (mediana) | medida na onda A; −50% na onda B |
| Autonomia | tempo sem intervenção por tarefa (mediana) | medido na onda A; ×2 na onda B |
| Auto-evolução | issues auto-geradas aceitas com predição confirmada | ≥ 50% no primeiro trimestre |

## Escopo

### Onda A — esforço pequeno, ganho medido (esta entrega)

- **A0. Eval confiável:** o eval de versões (`eval-engine`, hoje local e fora do git) passa a rodar k execuções por par, reportar média ± IC e pass^k, e vira artefato versionado.
- **A1. Regras que o agente segue:** frase de precedência do código sobre instruções em `rules.md` e gate que sinaliza regra condicional nas regras emitidas.
- **A2. Custo honesto:** custo faturado por tarefa aceita como métrica de topo do `receipt stats`, com manifesto do harness e variância.
- **A3. Prefixo estável:** `tools/list` e saídas das tools byte-estáveis entre chamadas; orçamento de bytes das descrições.
- **A4. Prova amarrada ao estado:** prova de verificação vale para a árvore de trabalho (commit + mudanças locais); `accept` exige check posterior à última edição.
- **A5. Integridade além do diff:** `start` grava snapshot de hash dos oráculos (testes, configs de teste, policies, catálogo); `check` e `accept` comparam.
- **A6. Orçamento antes de estourar:** `next` avisa ao passar de 70% do orçamento da faixa.
- **A7. Autonomia medida:** receipt separa falha de infraestrutura de falha de código e registra idas ao humano, tempo sem intervenção e falhas de gate.

### Onda B — esforço médio (detalhar ao abrir cada marco)

B1 cache de check por conteúdo entre sessões · B2 mutação restrita ao diff no `accept` · B3 critérios de aceite ocultos + canários + verbo de abortar · B4 contexto semente no `start` (arquivos inteiros, ≤ 8K tokens) · B5 checkpoint verificado com rollback · B6 DoR com detector de ambiguidade e perguntas em lote · B7 nível de autonomia por plano (dados × controle) + reparo de CI com abstenção · B8 escalonamento por histórico + dica de modelo por fase.

### Onda C — esforço grande

C1 ciclo de auto-evolução (seção abaixo) · C2 decomposição em DAG com worktrees paralelas e integração verificada · C3 receipt in-toto ligado à árvore git · C4 grafo de símbolos com leitura de arquivo como fallback.

## Ciclo de auto-evolução (C1)

Cadência semanal, disparado por agenda do projeto (cron local, CI agendado ou tarefa do host — o engine não presume fornecedor).

1. **Sinais (zero-token):** receipts, `.nano/cache/runs.jsonl`, memória do repositório, histórico do eval.
2. **Gaps determinísticos:** falhas agrupadas por assinatura (gate, comando, código de erro, arquivo), ordenadas por frequência × custo × tendência; auto-inspeção (gate nunca exercitado, comando fora do catálogo, spec sem receipt, alavanca sem medição).
3. **Reprodução:** gap só vira proposta depois de reproduzido; no máximo N por ciclo, num digest agrupado — nunca uma issue por falha.
4. **Issue com evidência e predição:** IDs de receipt/run e predição falsificável (métrica, delta, janela). Gap em policy, gate, permissão, orçamento ou suíte de eval nasce `human-only`.
5. **DoR:** `start` recusa issue de evolução sem evidência ou sem predição.
6. **Edição mínima** por issue, em worktree isolada.
7. **Eval em dois estágios:** smoke; depois a suíte fixa com k ≥ 5 por versão e um held-out rotativo que o proponente não vê.
8. **DoD confere a predição:** errou, reverte — mesmo que pareça boa. Toda variante (aceita ou não) entra em `.nano/evolution/variants.jsonl` com linhagem, diff e métricas.
9. **Humano:** PR com receipt e tabela estatística. Merge, release e qualquer mudança no plano de controle são humanos.
10. **Pós-release:** 2 ciclos de observação; sem o ganho previsto, a reversão vira issue automática.

**Fitness, em ordem estrita:** (1) sucesso no held-out sem regressão em nenhuma tarefa; (2) compliance 100% — zero `oracle:tamper`, zero violação de policy; (3) só então custo e tempo. Ganho de custo nunca compensa perda de qualidade; ganho dentro do ruído não conta.

## O que continua humano

- Merge e deploy em produção.
- Plano de controle: `.nano/policies/**`, `permissions.yml`, gates, orçamentos, configuração de CI, suíte e oráculos do eval.
- Liberar `oracle:tamper` e editar oráculos de teste ou critérios de aceite.
- Ambiguidade real de produto (as perguntas do DoR).
- Ações irreversíveis ou externas: segredos, migração de dados, publicação.
- Decidir depois que o engine interrompe um ciclo que não converge.

## O que já existe e esta spec não refaz

- `usage` com `cacheRead`/`cacheWrite` e custo por `.nano/pricing.yml` (spec 005): A2 muda o que é métrica de topo e acrescenta manifesto e variância; não refaz a contagem.
- Gates de contexto `cache-stable`, `budget` e `fresh` (spec 006): A1 e A3 estendem para regra condicional e para a superfície MCP.
- `verificationProof` por `headSha` (`src/core/verification.js`): A4 troca a identidade de commit pela identidade da árvore de trabalho.
- `oracle:tamper` por diff (`src/core/tamper.js`): A5 complementa com snapshot; não substitui.
- `budgetState` em `src/core/next.js` (só estouro): A6 acrescenta o aviso antes.
- Mapa código→teste no `start` e `map` do grafo (spec 006): B4 entrega contexto semente sobre eles.

## Não-escopo

- Engine chamando modelo (quebra zero-token). O ciclo C1 usa o agente do host para implementar; o engine só mede, julga e registra.
- Keepalive de cache de provedor (é cliente, não engine); o receipt só sinaliza pausa acima do TTL.
- Embeddings ou banco vetorial.
- Ranking de pessoas: métricas são de tarefa e de time (ADR 0008).
- Merge automático, inclusive de mudança auto-gerada.

## Critérios de aceite

Ver `acceptance-criteria.md`.
