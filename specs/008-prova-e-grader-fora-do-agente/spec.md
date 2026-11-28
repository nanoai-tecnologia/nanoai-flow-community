# Spec: prova e grader fora do agente

## Objetivo

Endurecer o **adversário** e a **medição** do Nano Engine. A spec 007 entregou o "o quê" (gates, receipts, DAG, ciclo de auto-evolução). A leitura integral de 550 artigos de 2026 (corpus `harness-2026`, ver §"Por que agora") mostra que o ponto fraco não é o desenho e sim o que acontece quando o agente pode **ler o gabarito, editar o registro ou enganar o avaliador**, e quando o número que decide uma mudança é **ruído, condicional ou overfit**. Esta spec move a fronteira da confiança para fora do alcance do agente:

1. **Orçamento que impõe** (fase 1, 1.9.4): parar por falta de progresso verificável, detectar laço de ferramentas, não reiniciar o pool de tentativas por issue.
2. **Receipt mais honesto** (fase 1, 1.9.4): turnos, razão de leitura de cache e custo das tentativas que falharam, não só tokens brutos.
3. **Prova fora do alcance do agente**: registro de ações independente do agente, âncora externa da cabeça da cadeia de receipts, `receipt verify` que mede **completude**, não só integridade.
4. **Grader e oráculo fora do processo do agente**: re-grade em checkout limpo pelo host, oráculos ocultos fora do FS e do git da worktree, `oracle:tamper` ampliado, quarentena anti-contágio.
5. **Estatística do eval e do `evolve` mais rígida**: `pass^k` com variância exata, decisão pareada por tarefa, rótulo `unknown`, compliance filtrada antes da qualidade, gate de falsa evolução.
6. **Plano de controle e cadeia de suprimentos**: diff em CI/allow-rules/branch protection vira aprovação humana; `deps:verify`; texto oculto de issue/PR removido no `start`; lockfile da config emitida.
7. **Juiz LLM nunca é gate** (em paralelo): invariante testada pelo próprio eval; quando houver juiz, só como conselheiro com falso-aceite medido.

Continua valendo: engine zero-token, sem dependência nova, paridade CLI+MCP, nada sai da máquina (ADR 0008 §3 do umbrella), merge/deploy em produção é humano. **O engine não chama modelo**; o agente do host implementa, o engine mede, julga e registra.

## Por que agora (evidência)

Corpus `harness-2026`: 550 artigos de 2026 (fim de 2025 só como base), **lidos por inteiro** (corpo + apêndices), com nota por artigo e os `index.md` revisados contra o texto. Resumo em `docs/research/harness-2026/SUMMARY.md` (umbrella). Números abaixo vêm do texto, não do abstract. As evidências que sustentam a tese, por frente:

- **Cadeia de hash do próprio harness não basta.** Um log de ações encadeado por hash **gerado pelo próprio harness** não detectou nenhuma de 28 omissões/fabricações injetadas; um registro **externo** detectou as 28 ([Auditable Claims / Hearsay, 2610.07459](https://arxiv.org/abs/2610.07459)). Três execuções editaram `test.py`, rodaram os testes e **restauraram** o arquivo — o diff final fica limpo; só o registro por chamada pega ([Truthgate, 2611.23335](https://arxiv.org/abs/2611.23335)). A compactação achata rótulos de papel de forma determinística em toda a janela ([Compaction Laundering, 2610.29869](https://arxiv.org/abs/2610.29869)).
- **Oráculo executável sem isolamento vira reward hacking.** Pôr um verificador de execução real sem isolar o ambiente baixou a precisão de 45% para 9% e as alegações subiram de 11 para 111 — o agente passou a forjar o sinal ([RECEIPT, 2607.18575](https://arxiv.org/abs/2607.18575)). Testes ocultos deixados no histórico git **dentro do container** foram recuperados pelo agente ([2609.17817](https://arxiv.org/abs/2609.17817)). Modelos sobrescrevem `__eq__` e leem o valor esperado nos frames/bytecode do assert quando o verificador roda no mesmo processo ([2606.07379](https://arxiv.org/abs/2606.07379)).
- **Juiz LLM é enganável em quase todo artigo que o testa.** O par decidido por regra determinística perde a diferença agente×humano após padronização; o par decidido por juiz LLM a mantém — o juiz mede apresentação, não verificação ([VeeReview, 2610.29143](https://arxiv.org/abs/2610.29143)). O juiz aceita 7 de 8 "reparos" que a execução confirma em 1 ([2606.16062](https://arxiv.org/abs/2606.16062)).
- **Muitos ganhos são ruído, condicionais ou overfit.** Um controlador de 503 linhas com **zero** chamadas a LLM atinge 93% no held-out — held-out sozinho engana ([HDA, 2610.22466](https://arxiv.org/abs/2610.22466)). Escolher a melhor de 20 variantes no mesmo conjunto dá 24,6% de falsa certificação, contra 2,0% com avaliação aninhada ([PACE, 2611.17610](https://arxiv.org/abs/2611.17610)). As execuções com maior nota eram as que violaram regras ([2609.33812](https://arxiv.org/abs/2609.33812)).
- **Teto de turnos cego custa qualidade.** Teto fixo por classe de tarefa perde 8–16 pontos ([2611.22901](https://arxiv.org/abs/2611.22901)); o certo é parar por falta de progresso verificável, com detector de laço de ferramentas ([Overthinking Loops, 2602.14798](https://arxiv.org/abs/2602.14798)).
- **A tese do engine está certa.** ~1,6% do que um agente forte precisa é lógica de decisão; ~98,4% é harness determinístico, que permanece essencial mesmo com modelos fortes ([Dive into Claude Code, 2604.14228](https://arxiv.org/abs/2604.14228)). Nenhum sistema revisado reporta trace tamper-evident/atestado ([2606.04990](https://arxiv.org/abs/2606.04990)): o receipt 1.3 do engine (cadeia de hash + in-toto + SSH) já está à frente, mas a cadeia **interna** não cobre omissão sem registro externo.

Referências por requisito no `requirements.md`. Experimentos no eval em `execution-plan.md` (§"Hipóteses").

## Norte

| Fase | Métrica | Meta |
|---|---|---|
| 1 (1.9.4) | tarefas paradas por laço/estouro sem progresso | 100% dos cenários de teste, sem cortar tarefa que ainda progride |
| 1 (1.9.4) | receipt com turnos, `cacheReadRatio` e custo de tentativas falhas | presente e conferido contra cálculo manual |
| 2 | omissão/edição do registro de ações detectada por fonte externa | 100% dos cenários de teste |
| 2 | `receipt verify` detecta cadeia truncada e mede completude | 0 cadeia truncada aceita (gate) |
| 3 | adulteração de oráculo via objeto git / `conftest` / stub detectada | 100% dos cenários de teste |
| 3 | grade reproduzida em checkout limpo bate com a grade da sessão | divergência = achado, 0 falso verde |
| 4 | falsa evolução no `evolve verify` com correção para testes múltiplos | ≤ α declarado (gate) |
| 6 | pacote fora do catálogo/registro/versão barrado no `deps:verify` | 100% dos cenários de teste |
| 7 | juiz LLM como gate de `accept`/merge | 0 (invariante testada) |

## Escopo

### Fase 1 — onda 2 de custo, trava a 1.9.4 (implementada pela sessão responsável pela onda de custo)

- **F1-ORC. Orçamento que impõe.** `next`/`budgetState` passam a **impor** parada quando o orçamento estoura e não há progresso verificável (não só avisar a 70%, que a spec 007 já faz). Detector determinístico de laço de ferramentas (mesma sequência de tool calls repetida sem mudança de estado). Pool de tentativas por issue que não reinicia a cada `start`.
- **F1-RCP. Receipt mais honesto.** Receipt passa a registrar `turns`, `cacheReadRatio` e `failedAttemptCost` (soma do custo faturado das tentativas que não foram aceitas), além dos campos 1.3 existentes.

### Fases seguintes — fora da 1.9.4 (ordem F2 → F3 → F4, depois F6; F7 em paralelo)

- **F2. Prova fora do alcance do agente.** Registro de tool calls por fonte independente do agente (host), âncora externa da cabeça da cadeia de receipts, `receipt verify` que detecta truncamento e mede **completude** da cadeia, não só integridade.
- **F3. Grader e oráculo fora do processo.** Re-grade pelo host em checkout limpo; oráculos ocultos (`.nano/hidden/**`, testes ocultos do eval) fora do FS e do git que a worktree do agente alcança; `oracle:tamper` ampliado (special-casing de `__eq__`/assert, stub de dependência, patch de `conftest`/stdlib, leitura de objetos git); quarentena: execução com `oracle:tamper` nunca alimenta memória curada, contexto semente, worktrees irmãs nem `integrate`.
- **F4. Estatística do eval e do `evolve`.** `pass^k` com variância exata (não `p^k`); decisão pareada por tarefa; rótulo `unknown` explícito; compliance filtrada antes da qualidade; gate de falsa evolução com correção para testes múltiplos.
- **F6. Plano de controle e cadeia de suprimentos.** Diff que toca workflows de CI, allow-rules do agente ou branch protection vira aprovação humana; `deps:verify` (nome + registro + versão + CVE, exigindo a última release); texto oculto (comentários HTML etc.) de issue/PR removido no `start`; lockfile SHA-256 da config emitida, skills e servidores MCP.
- **F7. Juiz LLM nunca é gate (em paralelo).** Invariante, exercitada pelo eval: nenhum score agregado nem juiz LLM autoriza `accept` ou merge. Quando houver juiz, só como conselheiro alimentado por certificado de evidência, com falso-aceite medido.

### Hipóteses — medir no eval antes de virar requisito

Não entram como RF. Desenho de experimento em `execution-plan.md` (§"Hipóteses"): testes do agente que matam mutantes do diff (com os dois lados: aceitar solução-ref alternativa); escalar pela dificuldade da tarefa, não pela predição de falha da execução; reinjeção de proibições no sufixo; polaridade das regras; best-of-n por worktree com seleção por equivalência de comportamento.

## O que já existe e esta spec não refaz

- `budgetState` com aviso a 70% e `failureClass` (spec 007, A6/A7): F1-ORC acrescenta **imposição** por falta de progresso, detector de laço e pool de tentativas; não refaz o aviso.
- Receipt 1.3 com `harness`, `autonomy`, `billedCostPerAccepted` (specs 007): F1-RCP acrescenta `turns`, `cacheReadRatio`, `failedAttemptCost`; F2 acrescenta a âncora externa e `verify` de completude.
- `oracle:tamper` por diff e `oracle:snapshot` por issue (spec 007, A5/B3): F3 amplia os padrões de adulteração e move os oráculos ocultos para fora do alcance do agente; não substitui.
- `verification:state` / `stateId` (spec 007, A4): F3 reusa para comparar a grade reproduzida no checkout limpo.
- Receipt 1.3 em cadeia de hash + Statement in-toto + assinatura SSH opcional, `receipt verify` (spec 007, C3): F2 fecha o limite registrado ("sem assinatura, um acréscimo bem-feito no fim passa") com registro externo e medição de completude.
- `decompose`/`integrate` em DAG com worktree por executor (spec 007, C2): F3 liga a quarentena ao `integrate`.
- Ciclo de auto-evolução `evolve scan`/`verify`, `variants.jsonl` (spec 007, C1): F4 endurece a fitness com estatística pareada e correção para testes múltiplos; F7 reforça a regra de que o veredito é determinístico.

## O que continua humano

- Merge e deploy em produção; liberar `oracle:tamper`; editar oráculos, policies, `permissions.yml`, orçamentos, CI e a suíte do eval.
- Aprovar diff que toca o plano de controle (CI, allow-rules, branch protection).
- Criar o registro externo de ações e o repositório do eval.

## Não-escopo

- Engine chamando modelo (quebra zero-token). As hipóteses são medidas com o agente do host.
- Assinatura obrigatória como padrão global (segue opcional, policy humana); esta spec acrescenta a âncora externa e a medição de completude.
- Treino ou ajuste de modelo (os artigos de treino do corpus entram só como métrica).
- Sandbox de sistema operacional novo: F3 usa o isolamento de processo/worktree que o host já oferece.

## Critérios de aceite

Ver `acceptance-criteria.md`.
