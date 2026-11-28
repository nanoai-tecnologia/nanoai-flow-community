# Plano de execução — prova e grader fora do agente

> Documento vivo. Mantenha Progresso, Decisões, Surpresas e Medições atualizados.

## Propósito

Depois desta spec, o resultado do agente depende menos de ele poder enganar o engine: a prova fica fora do seu alcance (registro externo, grade reproduzida pelo host), o oráculo roda isolado, a estatística do eval e do `evolve` barra ganho de ruído e overfit, e o orçamento impõe parada por falta de progresso em vez de confiar no agente. A fase 1 é parte da onda 2 de custo e trava a release 1.9.4; as demais fases vêm depois.

## Origem

Corpus `harness-2026`: 550 artigos de 2026 lidos por inteiro (nota por artigo em `<frente>/notas/<id>.md`, `index.md` revisado contra o texto, `SUMMARY.md` consolidado — versionados no umbrella em `docs/research/harness-2026/`). Esta spec recorta os eixos de evidência determinística forte. A spec 007 cobriu o desenho; aqui endurecemos o adversário e a medição.

## Fases e dependências

1. **Fase 1 (1.9.4): F1-ORC + F1-RCP.** Onda 2 de custo. Independentes entre si; F1-ORC mexe em `next.js`/`budget`, F1-RCP em `receipt`/`stats`. Implementada pela sessão responsável pela onda de custo.
2. **F2 (prova fora do agente)** depende do registro externo de ações (criado por humano/host) e estende o `receipt verify` da spec 007 (C3).
3. **F3 (grader isolado)** depende de F2 (registro) e reusa `stateId`/`contentTree` (A4) e `oracle:tamper`/`snapshot` (A5/B3).
4. **F4 (estatística)** depende do eval confiável (A0) e fecha o `evolve verify` (C1).
5. **F6 (plano de controle + supply chain)** é independente das demais; estende B7 (autonomia por plano).
6. **F7 (juiz nunca é gate)** roda em paralelo a partir de F2: é invariante, não feature nova, exercitada pelo eval.

Ordem pedida: F2 → F3 → F4, depois F6, com F7 em paralelo. Fase 1 primeiro, pois trava a 1.9.4.

## Mapa de alavancas (corpus harness-2026, leitura integral)

Números do texto completo (abstract corrigido). Esforço: P pequeno, M médio, G grande.

| Item | Evidência | Fase | Esforço |
|---|---|---|---|
| F1-ORC orçamento que impõe | teto de turnos cego perde 8–16 pp ([2611.22901](https://arxiv.org/abs/2611.22901)); laço de ferramentas ([2602.14798](https://arxiv.org/abs/2602.14798)) | 1 | P–M |
| F1-RCP receipt honesto | prompt+schemas ≈ 75% do custo ([2607.12161](https://arxiv.org/abs/2607.12161)); custo por fase/issue ([2610.15093](https://arxiv.org/abs/2610.15093)) | 1 | P |
| F2 prova externa | cadeia interna pega 0/28 omissões, externa 28/28 ([2610.07459](https://arxiv.org/abs/2610.07459)); editar-rodar-restaurar ([2611.23335](https://arxiv.org/abs/2611.23335)); laundering na compactação ([2610.29869](https://arxiv.org/abs/2610.29869)) | 2 | M |
| F3 grader isolado | sem isolamento 45%→9% ([2607.18575](https://arxiv.org/abs/2607.18575)); testes ocultos no git do container ([2609.17817](https://arxiv.org/abs/2609.17817)); `__eq__`/bytecode ([2606.07379](https://arxiv.org/abs/2606.07379)); contágio ([2609.04170](https://arxiv.org/abs/2609.04170)) | 3 | M |
| F4 estatística | held-out sozinho engana ([2610.22466](https://arxiv.org/abs/2610.22466)); melhor-de-N = 24,6% falsa certificação ([2611.17610](https://arxiv.org/abs/2611.17610)); `p^k` viesado ([2611.19614](https://arxiv.org/abs/2611.19614)); `k>n` não identificável ([2609.09245](https://arxiv.org/abs/2609.09245)); nota de violador ([2609.33812](https://arxiv.org/abs/2609.33812)) | 4 | M |
| F6 controle + supply chain | CI control-plane ([2611.23251](https://arxiv.org/abs/2611.23251)); versão não coberta por origem ([2607.15143](https://arxiv.org/abs/2607.15143)); alucinação de pacote 3,6–5% ([2605.17062](https://arxiv.org/abs/2605.17062)); injeção via repo ([2611.28763](https://arxiv.org/abs/2611.28763)) | 6 | P–M |
| F7 juiz nunca é gate | regra vs juiz ([2610.29143](https://arxiv.org/abs/2610.29143)); juiz 7/8 vs execução 1/8 ([2606.16062](https://arxiv.org/abs/2606.16062)) | paralela | P |

## Hipóteses (medir no eval antes de virar RF)

Cada uma vira RF só depois de k ≥ 5 execuções pareadas por tarefa no eval, com decisão por IC não-sobreposto (regra do ruído) e custo faturado por tarefa aceita ao lado da qualidade. Desenho:

- **H1. Teste do agente mata mutante do diff.** Hipótese: exigir que o teste novo reprove mutantes do diff no `accept` reduz patch "plausível mas errado" sem barrar patch correto. Risco medido ([2610.18004](https://arxiv.org/abs/2610.18004)): rejeitar tudo maximiza a rejeição de errados mas aceita só 34% dos corretos — o experimento precisa dos dois lados (fail-to-pass + mata mutante + **aceita** solução-ref alternativa). Métrica: sucesso nos ocultos × falso-rejeite de patch correto.
- **H2. Escalar pela dificuldade da tarefa, não pela predição de falha da execução** ([2610.05572](https://arxiv.org/abs/2610.05572): dentro da mesma tarefa a predição é acaso). Métrica: custo faturado por aceite × sucesso, contra o escalonamento por histórico atual (B8).
- **H3. Reinjetar proibições no sufixo das respostas de `check`/`accept`** (tensão com o prefixo estável: vai no sufixo, não no prefixo). Métrica: fidelidade à proibição × custo de cache. Evidência fraca ([2604.20911](https://arxiv.org/abs/2604.20911): só proposto, não testado).
- **H4. Polaridade das regras** (proibição concreta acima de diretiva positiva), ciente de que dupla negação foi a pior redação ([2611.04367](https://arxiv.org/abs/2611.04367)). Métrica: obediência por redação, A/B com controle de comprimento.
- **H5. Best-of-N por worktree com seleção determinística por equivalência de comportamento.** Métrica: custo faturado por aceite × sucesso nos ocultos, contra tentativa única.

Toda regra ou skill nova passa por A/B com controle de comprimento, k execuções e held-out antes de entrar (converge com F4).

## Progresso

- [ ] (2026-11-28) Spec 008 escrita a partir do corpus harness-2026 (leitura integral de 550 artigos). PR de docs para `develop`.
- [ ] Fase 1 (F1-ORC + F1-RCP) implementada pela sessão da onda de custo; marcada para a 1.9.4.
- [ ] F2..F7 abrem marco a marco, fora da 1.9.4.

## Decisões

- **Spec nova, não emenda à 007.** A 007 está em fechamento e congela o escopo das ondas A/B/C; o corpus novo abre uma frente própria (adversário + medição) que merece spec, requisitos e eval próprios.
- **Fase 1 trava a 1.9.4; o resto não.** F1-ORC e F1-RCP são parte da onda 2 de custo. As fases de prova/grader/estatística são maiores e entram depois.
- **"Testar no eval" não vira RF.** Vira hipótese com desenho de experimento; só depois de medido pode virar requisito.
- **Engine não chama modelo, nem aqui.** O registro externo e o re-grade são do host/CI; o engine compara hashes.

## Surpresas e descobertas

- (2026-11-28) A leitura integral derrubou vários números de abstract (ver `docs/research/harness-2026/SUMMARY.md`, "O que a leitura integral mudou"). Exemplos que mudaram o desenho: teto de turnos puro perde 8–16 pp (por isso F1-ORC para por falta de progresso, não por teto cego); entrega de memória por gatilho tem ganho líquido fraco e piora modelos fortes (fora desta spec); held-out sozinho engana (por isso F4 decompõe o ganho).

## Medições

A registrar no fechamento da fase 1 (CA-08): eval k ≥ 5 contra a 1.6.2 com `turns`, `cacheReadRatio`, `failedAttemptCost`, e verificação de que `enforce`/`loopDetected` não cortam tarefa que ainda progride.

## Retrospectiva

A preencher no fechamento de cada fase.
