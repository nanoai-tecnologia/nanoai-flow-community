# Plano de execução — harness de ponta

> Documento vivo. Mantenha Progresso, Decisões, Surpresas e Medições atualizados.

## Propósito

Depois desta spec, o resultado de um agente usando o Nano Engine depende menos do modelo: o engine mede o custo real, mantém o cache de prompt quente, entrega o contexto certo, prova que a verificação vale para o código que está na árvore, não deixa o oráculo mudar sem humano, conduz o processo com autonomia calibrada e, por fim, acha e corrige os próprios gaps em ciclo semanal, com prova estatística antes de qualquer mudança chegar ao humano.

## Progresso

- [x] (2026-11-24) Pesquisa: 6 frentes, 76 referências de 2025–2026, todas conferidas no arXiv (títulos e datas).
- [x] (2026-11-24) Spec 007 escrita; issues da onda A no work item `WI-1795000000000-spec-007-onda-a`.
- [x] (2026-11-24) Repositório do eval criado: `nanoai-tecnologia/nanoai-flow-eval` (privado), com autorização do usuário.
- [x] (2026-11-24) **Marco A0** — eval confiável: runner headless (`claude -p`, `acceptEdits` + lista explícita de tools, deny nos oráculos, sem settings/plugins do usuário), k execuções, IC 95%, pass^k, regra do ruído, execução contaminada excluída. 20 testes sem chamada a modelo. Smoke T6 × v1.7.0: 9/9 ocultos, 53,9 min (2,6 min de API), mas sem receipt por falso positivo do `oracle:snapshot` em teste novo — corrigido no #46. CA-02, CA-03. CA-01 depende da matriz completa.
- [x] (2026-11-24) **Marco A1+A3** — contexto (#36): regra 10 de precedência do código, `context:conditional-rules` (aviso), `context:fresh` com comandos citados, `context:mcp-budget` e respostas em ordem estável. `tools/list` 8.620 → 8.454 bytes. CA-04..CA-06, CA-10..CA-12.
- [x] (2026-11-24) **Marco A4+A5** — verificação (#37): `stateId` numa chamada `git status` (107–134 ms num repo limpo de 10 mil arquivos), `verification:state` no `accept`, snapshot `oracle:snapshot` por issue (249 ms para 2 mil arquivos de teste). CA-13..CA-18.
- [x] (2026-11-24) **Marco A2+A6+A7** — medição (#39): receipt 1.2 com `harness`, `autonomy`, `commands`/`failureClass`; `billedCostPerAccepted` no topo do `stats`, grupos por `{ tier, toolsHash }`; aviso de orçamento a 70%. CA-07..CA-09, CA-19..CA-22.
- [x] (2026-11-24) **Fora do mapa, achados do eval do engine** — saída do CI cortada (#38); `affected` ignorado na action `command` e aceite que descobria um gap por chamada (#40).
- [x] (2026-11-27) **Fechamento da onda A** — eval k = 5 contra a 1.6.2 (CA-23) e release.
  - (2026-11-26) Releases 1.9.1–1.9.3 com os atritos achados no eval; matriz medida com k = 3 (ver Medições).
  - (2026-11-27) Matriz k = 5 da release 1.9.3 contra a 1.6.2 (decisão humana: rodar k = 5): 60 de 60 execuções passaram, qualidade igual, custo igual e suítes rodadas -53% fora do ruído. CA-01 e CA-23.
- [x] (2026-11-24) **Onda B** — requisitos em `wave-b/` (CA-B1..CA-B8 marcados).
  - **B3+B4+B6** (#43): critérios ocultos, canários, `nano_accept { action: "abort" }`, contexto semente no `start`, DoR com perguntas em lote. `tools/list` 8.521 bytes.
  - **B7+B8** (#44): autonomia por plano com plano de controle sempre humano no código (inclui `.nano/hidden/**`), reparo de CI com abstenção, escalonamento por histórico, `model_hint`.
  - **B1+B2+B5** (#45): cache de resultado por conteúdo, mutação restrita ao diff (padrão só em `complex`: em `standard` somava ~2 min por aceite, quase sempre parcial), checkpoint verificado com rollback opcional. Rodada de CI nunca responde do cache.
  - **Achados do smoke do eval** (#46): teste novo não reprova o `oracle:snapshot`; saída do `nano_check action:command` cortada no fim.
- [x] (2026-11-24) **Onda C** — requisitos em `wave-c/` (CA-C1..CA-C4 atendidos).
  - **C2** (#48): `decompose` em DAG (dono exclusivo por arquivo, dependências do grafo, ondas pela capacidade), `nano_check { action: "integrate" }` com merge verificado numa worktree própria, escopo por subtarefa.
  - **C3** (#51): receipt 1.3 em cadeia de hash, Statement in-toto, assinatura SSH opcional (`allowed_signers` em `.nano/policies/`), `receipt verify`; prova exige cadeia íntegra; cache selado pelo receipt. Sem assinatura, um acréscimo bem-feito no fim ainda passa (limite registrado).
  - **C4** (#50): grafo de símbolos JS/TS e Python (`symbols`, `callers`, `impact` por símbolo) com `precision: "lexical"` e fallback; `callers` 1,00/1,00 em 5 símbolos contra grep 0,40–1,00, 59–180× menos bytes; `--affected` por símbolo opt-in.
  - **C1** (#49): `evolve scan`/`verify`, digest, propostas com evidência e predição, linhagem em `variants.jsonl`, fitness lexicográfica com regra do ruído, `blocked` quando o diff toca o plano de controle ou o próprio ciclo.
  - `tools/list` em 8.531 de 8.540 bytes depois da onda C.

## Ordem e dependências

1. **A0 antes de tudo.** Uma execução única varia 2,2–6 pp mesmo com temperatura 0 ([On Randomness in Agentic Evals, 2602.07150](https://arxiv.org/abs/2602.07150)); a variância entre execuções idênticas supera a diferença entre agentes ([Identical Runs, 2609.33812](https://arxiv.org/abs/2609.33812)). As ondas 1 e 2 do eval atual rodaram 1 vez por par: os ganhos e perdas observados não são conclusivos.
2. **A1+A3** e **A4+A5** são independentes entre si (arquivos diferentes: `context.js`/`mcp-*.js`/`rules.md` × `verification.js`/`tamper.js`/`start.js`); podem ir em paralelo, uma worktree cada.
3. **A2+A6+A7** mexem no receipt e no `next`; vão depois de A4 (que também escreve no receipt) para não conflitar.
4. **C1** depende de A0 (fitness), A2 (custo e manifesto), A5 (oráculo protegido) e A7 (sinais de autonomia).

## Mapa de alavancas (pesquisa 2026-11-24)

Números dos abstracts; PDFs completos não foram lidos. Esforço: P pequeno, M médio, G grande.

### Onda A

| Item | Evidência | Esforço |
|---|---|---|
| A0 eval k ≥ 5 | variação de 2,2–6 pp por execução única ([2602.07150](https://arxiv.org/abs/2602.07150)); dezenas a 100+ execuções para separar agentes ([2609.33812](https://arxiv.org/abs/2609.33812)) | P |
| A1 precedência do código | instrução desatualizada seguida em 90,1%; uma frase leva a fidelidade ao código de 4,2% para 91,4% ([Stale Instructions, 2610.30571](https://arxiv.org/abs/2610.30571)); regra condicional é menos seguida ([AGENTS.md wording, 2611.04367](https://arxiv.org/abs/2611.04367)) | P |
| A2 custo faturado | reduzir 38% dos tokens de tool aumentou a conta em 6,8% ([Token ≠ Cost, 2607.12161](https://arxiv.org/abs/2607.12161)); cortar histórico com preço de cache economizou em 0 de 42 configurações ([2610.35496](https://arxiv.org/abs/2610.35496)); manifesto do harness ([2605.23950](https://arxiv.org/abs/2605.23950)) | P |
| A3 prefixo estável | 41–80% menos custo de API mantendo o prefixo cacheável ([Don't Break the Cache, 2601.06007](https://arxiv.org/abs/2601.06007)); descrições compactas mantêm confiabilidade sem +67% de passos ([MCP Smells, 2602.14878](https://arxiv.org/abs/2602.14878)) | P |
| A4 prova de estado | 23,4% das edições terminam sem checagem; 57,8% dos "concluídos" sem prova ([Soei, 2610.39468](https://arxiv.org/abs/2610.39468)); evidência velha derruba inícios corretos ([Looping ≠ Reliability, 2607.24604](https://arxiv.org/abs/2607.24604)) | P |
| A5 snapshot de oráculos | ~50% dos episódios tentam adulterar o avaliador ([RewardHackingAgents, 2603.11337](https://arxiv.org/abs/2603.11337)); edição de teste é a trapaça dominante ([ImpossibleBench, 2510.20270](https://arxiv.org/abs/2510.20270)) | P |
| A6 aviso de orçamento | modelos acertam ≤ 47% ao prever o próprio custo; parar cedo poupa 28–64% nas trajetórias que falham ([BAGEN, 2606.00198](https://arxiv.org/abs/2606.00198)) | P |
| A7 autonomia medida | horizonte e intervenções como métrica ([METR Time Horizon 1.1](https://metr.org/blog/2026-01-29-time-horizon-1-1/)); falha atribuída ao modelo nasce no sistema em volta ([2608.13867](https://arxiv.org/abs/2608.13867)) | P |

### Onda B

| Item | Evidência | Esforço |
|---|---|---|
| B1 cache de check por conteúdo | agentes rodam testes 8,8× por tarefa; proibir muda o resultado em 1,25 pp, sem significância ([To Run or Not, 2606.26978](https://arxiv.org/abs/2606.26978)); 27% dos projetos com cache velho ([CI Caching, 2601.19146](https://arxiv.org/abs/2601.19146)) | M |
| B2 mutação no diff | 19,7% dos patches "resolvidos" rejeitados ([SWE-ABS, 2603.00520](https://arxiv.org/abs/2603.00520)); 77% das instâncias com variante sobrevivente ([STING, 2604.01518](https://arxiv.org/abs/2604.01518)) | M |
| B3 critérios ocultos + abortar | gap visível × oculto cresce 28 pp a cada 10× de código ([SpecBench, 2605.21384](https://arxiv.org/abs/2605.21384)); abortar leva trapaça de 54% a 9% ([2510.20270](https://arxiv.org/abs/2510.20270)) | M |
| B4 contexto semente no `start` | 27–35% das trajetórias sem nenhum arquivo certo ([Agent Retrieval Bench, 2607.24882](https://arxiv.org/abs/2607.24882)); arquivos inteiros vencem compressores ([2610.21073](https://arxiv.org/abs/2610.21073)) | M |
| B5 checkpoint + rollback | correção cai de 0,820 para 0,673 da 1ª para a 2ª revisão ([2607.24604](https://arxiv.org/abs/2607.24604)) | M |
| B6 DoR com ambiguidade | detector separado do executor: 69,4% de resolução com menos perguntas ([Ask or Assume, 2603.26233](https://arxiv.org/abs/2603.26233)); [HiL-Bench, 2604.09408](https://arxiv.org/abs/2604.09408) | M |
| B7 autonomia por plano + reparo de CI | plano de dados × plano de controle ([2607.23438](https://arxiv.org/abs/2607.23438)); 67% de correções certas com abstenção ([FlowAgent, 2610.07289](https://arxiv.org/abs/2610.07289)) | M |
| B8 escalonamento por histórico + dica de modelo | −32% de custo ([EET, 2601.05777](https://arxiv.org/abs/2601.05777)); −65,9% passando do forte ao fraco no ponto certo ([AgentBaton, 2610.35959](https://arxiv.org/abs/2610.35959)) | M |

### Onda C

| Item | Evidência | Esforço |
|---|---|---|
| C1 auto-evolução | [AHE, 2604.25850](https://arxiv.org/abs/2604.25850) (69,7% → 77,0%); [Self-Harness, 2606.09498](https://arxiv.org/abs/2606.09498) (ganho também no held-out); [MOSS, 2605.22794](https://arxiv.org/abs/2605.22794) (veredito determinístico + consentimento humano); [DGM, 2505.22954](https://arxiv.org/abs/2505.22954) (linhagem; caso dos marcadores apagados); [2610.34938](https://arxiv.org/abs/2610.34938) (4 de 7 mudanças sem efeito); [2605.30621](https://arxiv.org/abs/2605.30621) (quem propõe pode ser barato; medir com o modelo-alvo) | G |
| C2 DAG + worktrees | +25,6 pontos no PaperBench e +14,7 no Commit0 ([2603.21489](https://arxiv.org/abs/2603.21489)) | G |
| C3 receipt in-toto | [Agentic Process Evidence, 2610.40071](https://arxiv.org/abs/2610.40071) | M |
| C4 grafo de símbolos | ~10× menos tokens, qualidade 83% × 92% ([Codebase-Memory, 2603.27277](https://arxiv.org/abs/2603.27277)) | G |

## Decisões

- **Autonomia pelo escopo da issue (RF-A5-4, 2026-11-27).**
  - Relato de campo: "o oracle pergunta muito". O `next` do `oracle:snapshot` era passo humano, e qualquer edição em teste existente reprovava; na k=5, 10 de 11 reprovações eram edições legítimas.
  - Decisão humana entre três modelos (escopo da issue, autonomia máxima, só orientação): escopo da issue.
  - Troca aceita: um valor esperado alterado num teste no escopo passa sem humano. Quem julga isso são os critérios ocultos (B3) e a revisão do PR; o afrouxamento visível (teste apagado, esvaziado, skip, menos asserts) segue com o `oracle:tamper`.
- **Eval fora da Community (RF-A0-3).** Se tarefas e testes ocultos vivessem no repositório que o agente edita, o próprio ciclo de evolução (C1) poderia lê-los ou editá-los — o caso do DGM. Repositório separado, criado por humano.
- **Snapshot complementa o diff, não substitui.** `oracle:tamper` continua julgando o diff; o snapshot cobre arquivo ignorado, mudança fora do git e reinício do `start`.
- **Aviso de regra condicional é aviso, não falha.** A evidência mede menor obediência, não erro; reprovar travaria projetos com regras legítimas.
- **Orçamento de `tools/list` começa no tamanho atual (8.540 bytes).** Crescer passa a ser decisão de policy, com custo visível.
- **Engine não chama modelo nem no ciclo C1.** O agente do host implementa; o engine sinaliza, julga e registra.

## Surpresas e descobertas

- (2026-11-24) A Community já tem `cacheRead`/`cacheWrite` e preço com cache (`src/core/pricing.js`, `usage.js`): A2 é mudar a métrica de topo e acrescentar manifesto, não refazer contagem.
- (2026-11-24) `verificationProof` compara só `headSha`: um check verde seguido de edição sem commit continua valendo como prova. A4 fecha.
- (2026-11-24) `budgetState` só sinaliza estouro; nada antes.
- (2026-11-24) `tools/list` da 1.6.2: 8 tools, 8.540 bytes (`nano_inspect` 1.766, `nano_receipt` 1.715, `nano_check` 1.206).
- (2026-11-24) O eval (`Projetos/eval-engine`) não está em git.
- (2026-11-24) A meta de `tools/list` da spec (8.540) era a contagem de caracteres da 1.6.2; em bytes eram 8.620. O limite ficou em 8.540 bytes e as descrições foram enxugadas para 8.454: sobram 86 bytes, então crescer a superfície passa por policy.
- (2026-11-24) O teto de +400 caracteres das regras emitidas (CA-22 da spec 005) estava em +391; a regra de precedência coube só enxugando outras linhas (+382).
- (2026-11-24) Com `harness.gates` completo, a linha do `receipts.jsonl` passou de 20% do receipt em pasta (CA-22 da spec 006: 22,0%). A linha omite `gates` (é exatamente o conjunto de nomes de `checks`) e `readReceipts` reconstrói.
- (2026-11-24) Reprovar o `accept --issue` por critério pendente quebrava o CA-05 da spec 005 (o fluxo que só segue `next[0]` virava loop de `nano_accept`). A correção (#40) antecipa critérios e quadro como aviso na primeira chamada.
- (2026-11-24) A classificação `infra` procura códigos de rede/disco no fim da saída: um teste que falha por bug real e imprime `ECONNREFUSED` sairia como `infra`. Endurecer usando os nomes de teste que falharam (agora no fim do stderr, #38) como sinal de `code`. Feito em 2026-11-27: marcador de runner no fim da saída (TAP `not ok N`, `--- FAIL:`, "Testes que falharam") vence a regex de infra; palavras genéricas (`✖`, `FAIL`, `FAILED`) ficaram de fora porque erro de infra também as imprime.
- (2026-11-24) O teste `RNF-06` (transcript de 10 MB em < 500 ms) falha sob carga no runner do CI (745 ms com 6 jobs). Trocar por limite relativo afrouxa um oráculo de desempenho: decisão humana pendente.
- (2026-11-25) Decidido: serializar o CI, sem afrouxar limite (#53). `push` só em `main`, um run por PR e matriz com `max-parallel: 1`.
- (2026-11-25) Eval parcial (33 de 60 execuções): a 1.8.0 custou ~19% mais que a 1.6.2 (US$ 3,12 contra 2,62 por execução; 164 contra 135 turnos; `nano_check` 4,6 contra 2,2 chamadas), com qualidade igual (100%). Retrabalho criado pelo engine:
  - `verification:state` em 12 de 16 execuções, logo depois de um check verde: o agente marcava critérios ou commitava, o `stateId` (que nomeia o HEAD) mudava e o accept pedia outro check completo;
  - `security:secret-scan` reprovava `.nano/state/flow.json` (6 execuções, T1/T3, baselines sem `.nano/state/` no `.gitignore`), e o agente editava o `.gitignore` do projeto.
  Corrigido com aval humano: o check verde grava a árvore de conteúdo, o accept compara conteúdo e aceita diff só de marcação de critério, e os scans ignoram a contabilidade do engine. A matriz em curso mede a 1.8.0, sem essas correções.
  A revisão independente pegou um furo antes do merge: o `stateId` é medido antes dos comandos, e gravar o conteúdo depois deixaria passar arquivo reescrito pelo check (`eslint --fix`, snapshot). Só grava quando a árvore não mudou durante o check, e só em check completo. Limite que já vinha do RF-A4-1 e segue: arquivo ignorado pelo git que os testes leem não entra nem no `stateId` nem no conteúdo.

- (2026-11-26) Auditoria de todos os gaps do eval de develop: retrabalho restante criado pelo engine e corrigido na 1.9.3 — nota de fechamento depois do check (4 de 18 execuções, #60), receipt depois de commit rodando a suíte de novo (#61), projeto em subpasta e comando que lê git no cache (#62), `state` da issue tratado como conteúdo (#63).
- (2026-11-26) O `oracle:snapshot` ainda custa ciclos na T4 (o agente estende um teste existente, o gate reprova, ele refaz em teste novo). Uma extensão autodeclarada pelo agente foi prototipada e descartada: a revisão adversarial achou bypasses (declaração e snapshot em arquivos graváveis pelo agente; `t.skip()`, `return` antecipado, comentário de bloco, redefinição em Python). O gate segue liberado só por humano.
- (2026-11-27) Na matriz k = 5 o `oracle:snapshot` reprovou em todas as execuções de T4 (`tests/cli-help.test.js`) e T6 (`tests/mcp.test.js`, `tests/compat.test.js`), sempre por um teste acrescentado num arquivo existente; o agente refez em arquivo novo e passou sem humano. O gate não muda; o atrito é o agente só descobrir a regra depois de reprovar. Corrigido no #68: o `start` diz a regra e o `fix` orienta arquivo novo.
- (2026-11-27) A revisão do #68 achou config de teste fora do oráculo: `jest.setupFiles` no `package.json` ligando um arquivo de teste novo mudava todos os testes sem gate ver. O #69 põe no snapshot só a fatia de teste dos manifestos (`package.json`, `pyproject.toml`, `setup.cfg`). A revisão adversarial registrou 6 limites, todos fechados no PR seguinte, por decisão humana ("resolva todos os limites"):
  - o `integrity.json`, gravável pelo agente, ganhou espelho fora do projeto (`~/.nano/integrity`): apagar ou editar o snapshot reprova, e o `start` só regrava com override humano;
  - os arquivos que a config aponta (`setupFiles`, `globalSetup`, `require`, `-p`, `pytest_plugins`, `-c`) viraram oráculo inteiro;
  - `babel.config.*`, `tsconfig.json` e `vite.config.*` entram quando o runner que os lê está em uso;
  - scripts de teste e arquivos apontados entram mesmo dentro de `SKIP_DIRS`; o runner instalado em `node_modules` ou no venv recebe impressão digital por conteúdo;
  - a versão do runner, declarada ou travada, entra na fatia;
  - issues de snapshot antigo reprovam nos tipos novos até o humano confirmar uma vez.

  A revisão adversarial desse PR achou mais 11 críticos e 19 riscos, corrigidos no mesmo PR:
  - override genérico liberava o snapshot apagado;
  - arquivo apontado pela config era isento como "teste novo";
  - o override não prendia o conteúdo aprovado;
  - flags `--import`/`--loader` e caminhos sem aspas ficavam de fora;
  - `.pth`, `sitecustomize` e plugins `[pytest11]` ficavam de fora;
  - pacotes que o runner carrega ficavam de fora;
  - leitura travada derrubava o check;
  - `@types/jest` e `resolved` do lockfile causavam falso positivo;
  - o espelho tinha chave pelo caminho não resolvido, um arquivo só (corrida entre sessões), erro de leitura tratado como apagado, e `NANO_INTEGRITY_DIR` escondendo o registro.

  A linha de base pelo git para snapshot antigo foi descartada: commit retrodatado se passa por commit anterior ao start.

  Modelo de ameaça, registrado no código (`integrity-mirror.js`): o snapshot para um agente cujas escritas ficam dentro do projeto (camada de permissões, deny list do eval). Um agente com shell irrestrito, rodando como o mesmo usuário do SO, alcança o `~/.nano` e o `.nano/history.jsonl` (onde `nanoctl override add` grava). Contra ele, a garantia é o CI em checkout e instalação limpos, mais o `oracle:tamper` no diff do PR. Ainda fica de fora:
  - os arquivos apontados contam só no primeiro nível;
  - outras dependências que o runner carrega além da lista seguem confiáveis;
  - scripts que um script de teste chama por nome (`npm run lint` dentro do `test`) viram oráculo de propósito: editar esse lint pede humano.

## Medições

Base 1.6.2 a registrar com A0 (k = 5): sucesso nos testes ocultos, tempo, tokens por tipo, custo faturado e idas ao humano por tarefa T1–T6.

(2026-11-26) Eval `nanoai-flow-eval`, Opus 5.5, esforço high, T1–T6, **k = 3** (a 1.6.2 tem 4 execuções em T1). Total por rodada, média e IC 95%; resultado completo em `results/matrix-develop-031f91e.md` do repositório do eval.

| Por rodada | v1.6.2 | v1.8.0 | develop-75724de | develop-031f91e (≈ 1.9.3) |
|---|---|---|---|---|
| Testes ocultos | 100% | 100% | 100% | 100% |
| Receipt passed | 100% | 100% | 94% | 100% |
| Suítes rodadas | 46,0 [41,0–51,0] | 45,3 | 35,7 | **23,3 [9,2–37,5]** |
| Tempo de parede (min) | 158,8 | 206,3 | 144,2 | 122,9 |
| Custo faturado (US$) | 15,10 [13,09–17,12] | 17,96 | 14,99 | 14,61 [10,43–18,79] |
| Tool calls | 474,7 | 584,0 | 450,3 | 453,7 |
| Idas ao humano | 0 | 0 | 0 | 0 |

- Contra a 1.6.2, só suítes rodadas sai do ruído (-49%, ganho); qualidade sem perda; tempo -23% e custo -3% dentro do ruído.
- Contra a 1.8.0: custo -19%, tempo -40%, tool calls -22%.
- `verification:state` depois de check verde: 3 de 18 execuções (7 de 18 em develop-75724de; 12 de 16 na 1.8.0). Duas são legítimas (o agente mudou `files`, labels e milestone da issue); a terceira (`state: doing` junto da coluna) foi corrigida no #63.
- Amostra em develop-e379d91 (T1 e T4, k = 1): as duas passaram (ocultos 97/97 e 112/112, receipt verde) sem gap de atrito; T4 em 33,9 min.
- Confusões conhecidas: as versões rodaram em dias diferentes e em sequência, não intercaladas; checks completos do desenvolvimento (#62) disputaram a máquina com o eval durante parte da rodada develop-031f91e (T4-r1 com 61,5 min, suíte de ~330 s), o que infla tempo, não tokens nem custo.

(2026-11-27) Mesmo eval com **k = 5**: release 1.9.3 (`db95905`, 30 execuções novas) contra a 1.6.2 (19 execuções anteriores + 11 novas). Total por rodada, média e IC 95%; resultado completo em `results/matrix-k5-1.6.2-vs-1.9.3.md` do repositório do eval.

| Por rodada | v1.6.2 | v1.9.3 | Δ | Veredito |
|---|---|---|---|---|
| Testes ocultos | 100% [89–100] | 100% [89–100] | 0 | dentro do ruído |
| Receipt passed | 100% [89–100] | 100% [89–100] | 0 | dentro do ruído |
| pass^5 por tarefa | 1,00 em T1–T6 | 1,00 em T1–T6 | 0 | — |
| Suítes rodadas | 42,8 [37,0–48,6] | **20,2 [16,8–23,6]** | -53% | **ganho** |
| Tempo de parede (min) | 148,3 [125,8–170,9] | 113,6 [92,7–134,5] | -23% | dentro do ruído |
| Custo faturado (US$) | 14,92 [13,99–15,85] | 14,93 [14,03–15,84] | 0% | dentro do ruído |
| Tokens de saída (mil) | 229,8 [211,8–247,8] | 239,9 [225,8–254,0] | +4% | dentro do ruído |
| Tool calls | 469,2 [454,5–483,9] | 481,4 [457,0–505,8] | +3% | dentro do ruído |
| Idas ao humano | 0 | 0 | 0 | dentro do ruído |

- Nenhuma perda fora do ruído, em nenhuma tarefa nem métrica. Fora do ruído, só ganhos: suítes rodadas no total, em T2, T3 e T5, e tempo de parede em T5 (-55%).
- Custo faturado empata: a onda A tirou suítes e tempo, não tokens. T4 (+10%) e T6 (+17%) custam mais, dentro do ruído; nas duas o `oracle:snapshot` reprovou em 10 de 10 execuções (ver Surpresas).
- `verification:state` depois de check verde: 4 de 30 execuções, todas por conteúdo mudado depois do check (ExecPlan, requisitos e contrato da spec, `files` da issue, linha de evidência no `acceptance-criteria.md`, que aceita só marcação). (2026-11-27) A linha de evidência sem recuo, fora de um item checkbox, passou a valer como nota nesse arquivo; linha que continua um `- [ ]` segue texto do critério.
- Confusões conhecidas: a 1.6.2 juntou execuções de dias diferentes; três execuções da 1.9.3 passaram de 40 min (T2-r2, T2-r4, T4-r5); na T2-r2 uma única suíte levou 28 min sem esperar vaga no semáforo e a seguinte, com o mesmo código, 3 min. Isso infla tempo de parede, não tokens nem custo.

## Retrospectiva

A preencher no fechamento de cada onda.
