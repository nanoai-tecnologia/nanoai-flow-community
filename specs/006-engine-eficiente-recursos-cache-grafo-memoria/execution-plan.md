# Plano de execução — engine eficiente

> Documento vivo. Use em mudanças complexas ou longas e mantenha as seções atualizadas.

## Propósito

Depois desta mudança, várias sessões e worktrees rodando o Nano Engine na mesma máquina não a travam: comandos pesados entram em fila, e o agente consulta a capacidade antes de abrir sessões/subagents. O contexto emitido fica estável para o cache de prompt, o `check` roda só os testes afetados durante o desenvolvimento (a suíte completa continua sendo a prova de conclusão), o repositório ganha memória versionada destilada dos receipts, e receipts ficam pequenos.

## Progresso

- [x] (2026-11-21) Análise e medições de baseline na linha `nano-flow`.
- [x] (2026-11-21) Spec 006 escrita na linha `nano-flow`.
- [x] (2026-11-21) ADR 0008 do umbrella: spec trazida para a Community (ADR 0008 §7 item 2) e ajustada ao que já existe (ver "Removido ou trocado").
- [x] (2026-11-21) Work item + issues: substituídos por PRs empilhados, um por marco (#17, #18, #20, #22 da Community), e pela issue de fechamento `FECH-1` do dogfood. Ver "Decisões".
- [x] (2026-11-21) **Marco 1 — recursos** (PR empilhado `feat/006-m1-capacidade-e-semaforo`). Ver "Marco 1 — entregue" abaixo.
- [x] (2026-11-21) **Marco 2 — formato** (entregue pela pilha da spec 005, Marco 4, PR #21, e completado no fechamento: linha JSONL com 20 linhas de falha, `receipt.layout` aceito, teste lado a lado `dir` × `jsonl`) (barato, destrava stats e memória): `receipts.jsonl`, truncamento de stdout, `receipt migrate`, `decisions` no receipt, `verificationProof` lendo o layout configurado. CA-18, CA-22..CA-24, CA-30.
- [x] (2026-11-21) **Marco 3 — cache** (Community M2, `feat/006-m2-cache-e-contexto`; CA-11 depende do `usage` da spec 005): gate `context:cache-stable`, teste de determinismo do `emit`, taxa de cache no `stats` (após spec 005 Marco 3). CA-09..CA-11.
- [x] (2026-11-21) **Marco 4 — grafo + testes afetados** (Community M3, `feat/006-m3-grafo-e-afetados`; ligação com `tier` depende da spec 005): extração de imports nos analyzers, `src/core/graph.js`, `check --affected`, `verificationProof` recusando execução só com afetados, ligação com `tier`. Antes: confirmar motivo do `--test-concurrency=1`. CA-12..CA-17, CA-29.
- [x] (2026-11-21) **Fechamento** (branch `chore/fechamento-005-006`): lacunas de teste e contrato apontadas na conferência critério a critério (CA-11, CA-17, CA-21, CA-22, CA-26, CA-27, CA-28, CA-30, schema do receipt), CI com coverage e refatoração para o CA-15. Ver "Fechamento" abaixo.
- [x] (2026-11-22) **CA-15 — fechamento** (branch `chore/fechamento-100`, issue `FECH-2`): testes que só precisavam de um check passaram a receber um, módulos que só repassam o check recebem por injeção, e o check ficou ~45% mais barato. Ver "CA-15 — fechamento" abaixo.
- [x] (2026-11-21) **Marco 5 — memória do repositório** (Community M4, `feat/006-m4-memoria`): `src/core/memory.js`, `memory build`, `index.md`, expiração. CA-19..CA-21.

## Emendas do blueprint (2026-11-21)

Fonte: blueprint `docs/strategy/2026-11-blueprint-melhor-do-mercado.md` do umbrella `nanoai-flow` (branch `docs/blueprint-2026-melhor-do-mercado`), seções 2 e 3 (P3, P4, P5, P6).

- **Frente 5 (§2, "Ideia de formato tabular"):** removido o experimento `format: "table"`/TOON (escopo item 9, RF-30, CA-25, antigo Marco 6). TOON economizou até 18% de tokens mas custou ~9 pp de acerto e quebrou chamadas paralelas de tools (arXiv 2605.29676). JSON compacto fica.
- **Frente 2 (P3):** gate `context:budget` — `AGENTS.md`/`CLAUDE.md` ≤ ~100 linhas como índice, skills ≤ 3 módulos (RF-14a, CA-34). Entra no Marco 3.
- **Frente 3 (P4):** o grafo gera o mapa código→teste entregue no `start` (TDAD: regressões de 6,08% para 1,82%) e um mapa do repositório ranqueado com orçamento fixo de tokens (RF-20a, RF-20b, CA-35, CA-36). Entra no Marco 4.
- **Frente 4 (P5):** memória só por atualização incremental, de sucessos e falhas; nenhuma entrada vira regra emitida sem gate ou aprovação humana (RF-22, RF-26a, CA-37, CA-38). Entra no Marco 5.
- **Frente 1 (P6):** recomendação limitada a 3–4 sessões supervisionadas; cota/rate limit do provedor como segundo teto; sugestão de `OLLAMA_NUM_PARALLEL` pela memória livre quando houver modelo local declarado (RF-04a..RF-04c, CA-31..CA-33). Entra no Marco 1.

## Ordem de entrega na Community (2026-11-21)

Quatro PRs empilhados, um por marco, sem a frente 5 (formato), que fica para depois:

1. **M1 — recursos** (`feat/006-m1-capacidade-e-semaforo`): `capacity`, semáforo, `runs.jsonl`.
2. **M2 — cache e contexto** (`feat/006-m2-cache-e-contexto`): `context:cache-stable`, `context:budget`, `context:fresh`, determinismo do `emit`.
3. **M3 — grafo** (`feat/006-m3-grafo-e-afetados`): imports, `graph.json`, `deps`/`dependents`/`impact`/`map`, `check --affected`, mapa código→teste no `start`.
4. **M4 — memória** (`feat/006-m4-memoria`): `memory build`, `index.md`, `decisions`.

### Marco 1 — entregue

- `src/core/capacity.js` (medição), `src/core/capacity-formula.js` (fórmula pura), `src/core/runs.js` (`runs.jsonl`), `src/core/slots.js` (semáforo), `src/core/heavy.js` (cola runner ↔ semáforo), `src/core/inspect.js` (`inspect --resources`).
- CPU por duas leituras de `os.cpus()` (500 ms); `loadavg` não é usado.
- Processos de agente só por `resources.agent_processes` (tasklist no Windows, `ps` no resto); sem declaração, `agents: null` com motivo.
- `runs.jsonl` guarda duração, código, memória livre antes/depois e o **pico** consumido (amostra de 1 s durante a execução; antes/depois sozinhos perdem o pico, porque a memória volta quando o filho sai). Arquivo cortado nas últimas 1.000 linhas ao passar de 512 KB.
- Tetos: humano (`supervised_sessions_cap`, 3–4, padrão 4), provedor (`provider_limits.requests_per_minute`/`tokens_per_minute` divididos pelo consumo por sessão, padrões 10 req/min e 50 mil tokens/min) e máquina. O `why` diz qual valeu; sem `provider_limits`, avisa.
- `local_model` → `OLLAMA_NUM_PARALLEL` (nome configurável em `parallel_env`); KV por slot de `kv_mb_per_slot` ou estimado por `context_tokens` (0,125 MB/token, ordem de grandeza de um modelo 7–8B em fp16 com GQA).
- Semáforo: vagas em `~/.nano/slots` (ou `resources.slots_dir`), arquivo por vaga com PID, host, comando, projeto, peso e prazo (`timeout_seconds` + 60 s). Checar-e-criar sob lock de diretório (`mkdir` atômico). Vaga órfã (PID morto no mesmo host, prazo vencido, arquivo ilegível) é apagada por quem tenta adquirir. Liberação em `finally`, no `exit` e em SIGINT/SIGTERM.
- Total de vagas recalculado a cada tentativa **sem pausa de amostragem** (aquisição livre < 50 ms): a CPU vem do delta de `os.cpus()` contra a última leitura guardada em `<slots>/cpu.json` por qualquer sessão (tempos são cumulativos desde o boot; leitura com menos de 200 ms ou mais de 60 s não conta), e a memória livre é a atual. CPU e memória estimadas dos próprios ocupantes são devolvidas, senão contariam duas vezes. `resources.max_heavy_commands` fixa o total. `inspect --resources` mostra esse mesmo total em "Vagas pesadas".
- Fila com backoff (100 ms → 2 s), progresso a cada 5 s em stderr, timeout `resources.queue_timeout_seconds` (padrão 600) com a mensagem do contrato.
- `NANO_SLOT_HELD`: filho de quem já tem vaga não entra na fila de novo. Sem isso, `check` segurando vaga para `coverage`, cuja suíte roda `nanoctl` de novo, esperaria por si mesmo até o timeout.
- Reuso (memo da spec 004) responde antes da execução: resultado reaproveitado não pega vaga (CA-28).
- `heavy: true` em `test`, `coverage`, `build`, `e2e` do template e em `test`, `coverage`, `e2e` do catálogo do engine; `.nano/cache/` no `.gitignore` do template e do repo.
- Texto emitido (item 6 do fluxo) manda ver a capacidade (`resources: true`) antes de abrir sessões. Texto curto de propósito: a spec 005 limita o crescimento das regras emitidas a +400 caracteres (CA-22 dela), e as duas specs dividem esse orçamento.

### Marco 2 — entregue

- `src/core/context.js` com três gates sobre o que o `emit` escreve para qualquer host (regras, cópias por escopo, skills; scripts de hook e settings ficam fora porque não entram no prompt). Cada gate audita o conteúdo planejado **e** a cópia em disco quando ela diverge (edição manual).
- `context:cache-stable`: data/hora ISO, UUID, hash ≥ 12 hex (com dígito e letra), timestamp de 10–13 dígitos, caminho absoluto (drive Windows ou `/Users|home|tmp|var|...`) e contador (`execução #42`, `run #3`). Allowlist por linha em `rules.context_cache_stable.allowlist`.
- `context:budget`: `AGENTS.md`/`CLAUDE.md`/regras de host ≤ `max_lines` (100) e ≤ `max_bytes` (12.000, o blueprint P3 pede linhas e bytes); skill ≤ `max_skill_modules` (3) arquivos, `SKILL.md` incluso. Allowlist por arquivo ou nome de skill.
- `context:fresh` (blueprint P3, teste de frescor): link relativo e caminho entre crases com barra que não existem reprovam; placeholders (`NNN`, `<id>`, glob, URL, `~`) não contam. Caminho que o git ignora não conta como citação velha: é artefato local que o `init` cria (a skill do engine cita `.agent/PLANS.md`, e este repo ignora `.agent/`). Assim o repo não precisa editar `quality.yml` — o gate `oracle:tamper` da spec 005 trata edição de policy como decisão humana; os três gates nascem ligados por padrão.
- Determinismo do `emit` (CA-10): duas execuções com `--ide all` geram os mesmos bytes e a segunda não muda nada.
- `emitters.js` ganhou `emittedTargets` (todos os hosts) para os gates.

### Marco 3 — entregue

- `src/core/analyzers/imports.js`: imports por linguagem (JS/TS relativo, Python absoluto/relativo, PHP `use`/`require`, Go com `go.mod`, Java) e símbolos exportados para o mapa. Literal de caminho de código em JS (`'bin', 'nanoctl.js'`) vira aresta quando aponta para um único arquivo: teste que sobe a CLI por caminho não importa a CLI, e sem isso o `--affected` perderia esses testes.
- `src/core/graph.js`: `graph.json` versionado (v1) em `.nano/cache/`; nó reaproveitado sem leitura quando tamanho e mtime batem; hash decide se reparseia. Arestas resolvidas em memória a cada carga.
- `src/core/graph-query.js`: `deps`, `dependents`, `impact` (profundidade 5, níveis, testes, 50 itens + `omitted`) e `map` (PageRank de 20 iterações, empate por caminho, orçamento em caracteres/3,2). `codeTestMap` para o `start`.
- `src/core/affected.js`: diff contra a base (merge-base com `origin/HEAD`, `origin/main`, `main`… ou `--base`) + não rastreados, sem `.nano/cache/`. Suíte completa quando: sem git, grafo inválido, config/lockfile/`commands.yml`/`project.yml`/policies (ou `affected.full_on`), arquivo fora do grafo. Markdown não executa e não força suíte.
- `check --affected`: o catálogo declara como rodar um subconjunto (`affected_command` com `{tests}` no comando `test`); sem isso, suíte completa com motivo. O resultado afetado é pré-carregado no memo da spec 004 para `test` e `coverage`, então o `check` composto e o gate de coverage reaproveitam a mesma execução.
- `verificationProof` recusa receipt com `affected.mode` diferente de `full`.
- `start` devolve `tests` (até 20 + `testsOmitted`) e acrescenta ao protocolo "Estes testes cobrem o que você vai mexer"; a issue declara `files` no trace-input, e caminhos entre crases no título/critérios também contam. Sem arquivo no grafo: `testsReason`.
- `--test-concurrency=1` confirmado antes de mexer: os arquivos de teste já rodam em processos separados (sem `chdir`/env compartilhados entre arquivos, só leitura do repo), então o motivo não é estado compartilhado. A serialização protege o Windows dos `EACCES/EBUSY/EPERM` transitórios ao disparar muitos processos (o `test-suite.mjs` e o runner têm retry para isso) e a memória: cada arquivo sobe CLIs filhas. A suíte continua serial; o ganho vem de rodar menos arquivos.

#### Medições do Marco 3 (2026-11-21, Windows 11, 8 núcleos, máquina compartilhada com outras sessões rodando suítes)

| Execução | Arquivos de teste | Tempo | vs completa |
|---|---|---|---|
| Suíte completa (`node tools/test-suite.mjs`, sem coverage) | 58 | 375 s | — |
| Afetados por `src/core/runtime.js` | 11 | 197 s | −47% |
| Afetados por `src/core/slots.js` | 39 | 307 s | −18% |
| Afetados por `src/core/yaml.js` | 49 | 390 s | ±0 (ruído) |
| Suíte completa com coverage (árvore final M1..M4) | 58 | 437 s | — |

- Alcance por arquivo de `src/core` (95 arquivos): mínimo 10, p25 18, mediana 32, p75 35, máximo 52 dos 58 arquivos de teste.
- **CA-15 (−60%) não foi atingido neste repo.** O grafo está certo; o repo é que concentra o custo em testes que alcançam tudo: `cli-help`, `cli`, `contracts-exit` e afins sobem `bin/nanoctl.js`, cujo `main.js` importa todos os módulos, e só o `cli-help` leva ≈150 s (103 invocações da CLI). Qualquer mudança em `src/core` alcança esses testes. Caminhos para a meta, fora deste marco: imports preguiçosos por subcomando no `main.js` (o teste de help deixa de depender de todo o core) e dividir o `cli-help` por subcomando.
- RNF-04: `capacity` 514 ms (meta < 700 ms, inclui a amostra de 500 ms); vaga livre 9 ms (meta < 50 ms); grafo incremental com 1 arquivo tocado 225 ms e 1 arquivo relido (164 nós; meta < 1 s em 5.000 arquivos — não medido nesse tamanho). Medido em 2026-11-27 (`tests/graph-budget.test.js`): 5.000 arquivos, 1 tocado, 1 relido, 863 ms sem git na máquina de desenvolvimento e 950–1.150 ms com um eval rodando ao lado; o teste aceita < 1 s ou até 4× a listagem + stat crua dos mesmos arquivos.

### Marco 4 — entregue

- `src/core/memory.js` + `src/core/memory-sources.js`: `memory build` lê receipts (pastas e, se existir, `receipts.jsonl` da frente 5), decisões (com resultado verde/vermelho), overrides do `history.jsonl` e gates que falharam ≥ 3 vezes em 30 dias, com a correção do primeiro receipt verde seguinte.
- Incremental e determinístico: sem relógio (datas das fontes; janela relativa ao receipt mais novo), contagem = máximo entre gravado e derivado (apagar receipt antigo não reduz nada), entradas nunca somem, campos de aprovação humana sobrevivem, chaves em ordem fixa.
- `index.md` ≤ 60 linhas, ranqueado por recorrência × recência; entrada com arquivo inexistente vira `stale` e sai do índice.
- Toda entrada nasce `status: proposed`. Nada lê a memória para emitir regra; o texto emitido só aponta para o índice.
- `decisions` no receipt (`{ what, why, files }`, renderizadas em `agent-decisions.md`) veio pela pilha da spec 005 (`receipt-format.js`), no mesmo formato; o `memory build` lê as pastas e as linhas de `receipts.jsonl`. O `decisions.js` que a 006 tinha saiu na integração.

### Fechamento (2026-11-21)

Conferência critério a critério contra a `main` 2aa8d56: 30 atendidos, 6 parciais (CA-11, CA-21, CA-22, CA-27, CA-30 e contratos), CA-15 não atingido. Todos os parciais foram fechados com teste; o CA-15 foi atacado com refatoração e ficou parcial.

- **CA-22 real:** receipt verde 1.680 B (linha) / 12.057 B (pasta) = 13,9%; com falha e ~500 linhas de stdout, 2.408 / 13.501 = 17,8% (era 21,8%) depois de a linha JSONL guardar 20 linhas da falha.
- **CA-27:** o CI passou a rodar `node tools/test-suite.mjs --coverage` (uma execução, limite 80%). Branch final: 671 testes, 670 ok, 1 skip; coverage 97,17% linhas, 86,99% branches, 91,91% funções.
- **CA-30:** a spec dizia `receipt.layout`, o código lia `receipts.layout`; os dois valem agora (`receipts.layout` vence).

#### CA-15 — refatoração e medição

Medido por arquivo de `src/core`: tempo dos testes que `graph impact` devolve ÷ suíte serial completa (tempos por arquivo de teste, Windows 11, 8 núcleos; o tempo por arquivo varia até 2× entre execuções nesta máquina, por isso as faixas).

| Momento | Suíte serial | Arquivos com corte ≥ 60% | Corte mediano |
|---|---|---|---|
| `main` 2aa8d56 | 279 s | 1 de 103 | 25% |
| Fechamento | 229–313 s | 31–34 de 113 | 29–38% |

O que mudou, sem pular teste alcançado (o grafo continua conservador):

- `help` respondido antes do despachante (`src/cli/help.js`); `cli-help` roda no processo e saiu do fecho de todo arquivo do core (31 s → ~12 s).
- CLI com módulos por subcomando (`src/cli/modules.js`, `import('...')` literal = aresta).
- Literal que só nomeia arquivo de teste deixou de ser aresta (testes herdavam o alcance de outro teste citado em string).
- `src/core/gates.js` separado de `checks.js`: teste de gate não alcança doctor/accept/trace (63 → 45 arquivos).
- `generateReceipt` recebe o check: fecho do `receipt.js` 66 → 10.
- 14 arquivos de teste de unidade deixaram de importar `mcp.js`/CLI só para uma checagem de paridade; a checagem foi para os testes de paridade e cada arquivo ganhou um teste direto (nenhuma asserção removida; 492 → 519 casos).

**Por que não chegou a 60% na mediana.** 11 arquivos de teste passam pela superfície MCP ou pela CLI e alcançam o core inteiro, e os testes caros são de fluxo integrado (`start` → `check` → `accept` → `receipt`). Simulação com o grafo real: se o grafo seguisse o nome da tool até o handler, os testes MCP ainda alcançariam `flow.js` (80 de 113 arquivos) e a mediana ficaria em ~33%. A meta na mediana exige trocar testes de fluxo por testes de unidade — fica para spec própria.

#### CA-15 — fechamento (2026-11-22)

Mesma medição (tempo serial por arquivo de teste × `graph impact`, Windows 11), duas execuções:

| Momento | Suíte serial | Arquivos com corte ≥ 60% | Corte mediano |
|---|---|---|---|
| `main` 0b4c7a8 (v1.6.0) | 229 s | 34 de 104 | 33% |
| Fechamento do CA-15 | 202–205 s | 59 de 104 | 63–64% |

Antes de mexer, um simulador sobre o grafo real (`deps` trocadas por hipótese, tempos medidos) mostrou onde estava o custo: o fecho de `checks.js` (64 arquivos) alcançado por testes que só queriam um resultado de check, e o fecho do `init` (26) alcançado por fixtures. O que mudou:

- **Check mais barato (733 → ~400 ms no fixture de fluxo).** 11 chamadas ao git por check viraram 6:
  - `gates.js` lista os arquivos analisáveis uma vez para os gates de tamanho e os três scans;
  - `diff.js` usa um `git diff --raw --numstat` só e resolve a base sem o `rev-parse` prévio;
  - o diff da tarefa fica no memo do check, compartilhado entre o tier do `accept` e o `oracle:tamper`.
- **Injeção onde o módulo só repassa o check.** `watch(root, onEvent, { check })` e `rankCandidates(root, options, oracle)`: a CLI e o `flow.js` passam `runCheck`, então o comportamento do produto não muda; os testes de watch e de vagas passam `runGates`. `assess` passou a usar `runGates` direto: ele só lê falhas de gate e calcula o doctor à parte, então os relatórios de capacidade eram descartados.
- **Testes que só precisavam de um check recebem um.** `receipt-format` e `onboarding-guide` passam um check sintético ao `generateReceipt` (o CA-22 usa `tests/fixtures/engine-check.json`, o check real do repo capturado com `--skip-project-commands`); `verification`, `check-fast` e `slots` usam `runGates`; `affected-fixture` escreve o contrato mínimo em vez de chamar `initProject`.
- **Testes do repo do engine separados.** CA-12, CA-14 e CA-36 citam caminhos reais do engine e foram para `tests/graph-engine.test.js`; o teste do `runCheck` completo foi para `tests/check-run.test.js`. O `oracle:tamper` acusa `check-fast.test.js` (11 → 10) e `graph.test.js` (10 → 7); liberar é override humano na `FECH-2`.
- O fixture do CA-27 imprime antes de falhar: falha silenciosa é tratada como transitória e repetida pelo `runner.js`.

Nenhum teste alcançado deixou de rodar e nenhuma asserção saiu: 680 testes, 679 ok, 1 skip (o mesmo de antes).

## Removido ou trocado (já existe na Community)

- **`full_suite_on_accept`** (RF-19 e CA-17 originais): trocada pelo gate de verificação existente. Em vez de policy nova, `verificationProof` passa a exigir `affected.mode` ausente ou `full`; com `require_verification_proof` ligado, receipt só de afetados não conclui a tarefa.
- **Limite de concorrência do `parallel`**: a spec 004 deixou `max_parallel` como evolução. O semáforo cobre o caso para comandos pesados; não haverá `max_parallel` separado.
- **Reexecução de comandos dentro do `check`**: o reuso da spec 004 já resolve. O semáforo não reexecuta nem segura vaga para resultado reaproveitado.
- **Mínimo de Node 18.17** como motivo para JSONL e para os fallbacks: a Community exige Node ≥ 20. O motivo do JSONL continua válido (`node:sqlite` só a partir do 22.5).
- **Medição "gate `test` ~63–70 s"** da linha `nano-flow`: trocada pela da Community (398 testes, ~392 s em `npm test`).

## Descobertas

- Máquina de desenvolvimento (2026-11-21): 8 núcleos, 15,4 GB RAM, 4,2 GB livres; 20 processos do host de agente com ~4,5 GB no total.
- `os.loadavg()` = `[0, 0, 0]` no Windows; precisa amostrar `os.cpus()`.
- Suíte da Community: `node --test --test-concurrency=1` em `tools/test-suite.mjs` (`nodeTestArgs`). Na linha `nano-flow` a serialização veio junto com tratamento de `EACCES/EBUSY/EPERM` transitório no Windows — provável motivo também aqui, a confirmar antes de paralelizar.
- `src/core/runner.js`: `spawn` sem controle entre processos; `runParallel` usa `Promise.all` sem limite.
- `agent-decisions.md` tem uma linha fixa ("Receipt portátil gerado pelo Nano Flow.").
- `history.jsonl` guarda só `{at, score, level, onboarding}`.
- `src/core/emitters.js` não usa data/hora: emissão já é estável; o gate previne regressão.
- Analyzers (`src/core/analyzers/*`) extraem funções e o nome delas por linguagem (`functionName`, identidade estável trazida da linha `nano-flow`); ponto natural para extrair imports.
- `verificationProof` (`src/core/verification.js`) lê `.nano/receipts/<id>/summary.json` do receipt mais recente: o layout `jsonl` não pode quebrar essa leitura.
- `nano_rank_candidates` roda `runCheck` em N worktrees; com comandos do projeto, é o maior gerador de comandos pesados simultâneos.

## Decisões

- (Fechamento) Work item e issues por frente foram substituídos por um PR empilhado por marco e pela issue de fechamento `FECH-1` do dogfood: a rastreabilidade ficou nos PRs e no ExecPlan, sem board.
- (Fechamento) CA-15 registrado como parcial com medição, sem rebaixar a meta: o grafo não pula teste alcançado, e reescrever a meta para caber no número seria trapaça de oráculo.
- (CA-15, 2026-11-22) Injeção do check em `watch` e `rank` em vez de import preguiçoso: `import('...')` literal continua aresta no grafo (de propósito), então só tirar a dependência do módulo muda o que o teste alcança. Sem padrão: chamar sem o check é erro explícito, para nenhum caminho cair silenciosamente num check diferente.
- (CA-15, 2026-11-22) Mover teste entre arquivos dispara `oracle:tamper` no arquivo de origem. Não se contornou o gate: o achado fica para override humano registrado na `FECH-2`.

- (M1) `avgSessionMb` padrão 250 MB (contrato). O blueprint P6 fala em 0,3–0,5 GB por sessão somando servidores MCP; com `agent_processes` declarado, o valor medido substitui o padrão.
- (M1) Sem FIFO estrito na fila: polling com backoff limitado pelo timeout. Ordem justa exigiria tickets de espera; fica como evolução se o dogfood mostrar inanição.
- (2026-11-27) FIFO entregue (`src/core/slot-tickets.js`): quem espera deixa um ticket nomeado pela chegada, com o peso, e a vaga só vai para quem não tem à frente ticket vivo que caiba agora (backfill: o leve não espera atrás de um pesado que não cabe). Ticket parado há 15 s, de PID morto ou com JSON inválido parado há 15 s é órfão; arquivo ocupado é relido, não apagado. Fail-open mantido: erro nos tickets vira fila sem ordem, nunca bloqueio.
- (M1) `inspect` entrou como apelido de `detect` na CLI (`detect | stacks | inspect`), sem capability nova; o MCP ganhou só o parâmetro `resources`.

- Repo de destino: `nanoai-flow-community`, core canônico (ADR 0008 §7 do umbrella).
- Sem tool MCP nova: parâmetros em `nano_inspect_project`, `nano_overview`, `nano_run_check`, `nano_generate_receipt` (coerente com a consolidação de tools prevista).
- Semáforo em arquivos no home do usuário, não em `.nano/`: precisa valer entre worktrees e projetos diferentes.
- Fail-open: semáforo indisponível nunca impede o trabalho; só avisa.
- Subagents têm limite próprio baixo de custo local; o gargalo deles é rede/cota, não CPU.
- JSONL em vez de SQLite enquanto o mínimo for Node < 22.5.
- Saída para o modelo é JSON compacto; formato tabular/TOON descartado (emenda do blueprint).
- Prova de conclusão continua sendo a suíte completa: `--affected` acelera o ciclo de desenvolvimento, não o `accept`.
- Memória é do repositório; memória entre repositórios é Enterprise.

## Interfaces e dependências

- Novos: `src/core/capacity.js`, `src/core/slots.js`, `src/core/graph.js`, `src/core/memory.js`.
- Alterados: `src/core/runner.js`, `src/core/commands.js`, `src/core/receipt.js`, `src/core/checks.js`, `src/core/accept.js`, `src/core/verification.js`, `src/core/analyzers/*`, `src/core/mcp-tools.js`, `src/core/capabilities.js`, `src/core/emitters.js`, `src/core/templates.js`, `src/cli/main.js`, `tools/test-suite.mjs`, `schemas/receipt.schema.json`.
- Depende da spec 005 (`usage`, `tier`, `detail`).

## Validação

- Teste de semáforo com 2 processos Node reais disputando vaga.
- Medição do gate de testes completo vs `--affected` com 1 arquivo alterado.
- Medição de bytes por receipt antes/depois.
- Execução em Windows (máquina de desenvolvimento) e Linux (runners self-hosted da org).

## Resultado e retrospectiva

(2026-11-21) Quatro marcos em PRs empilhados (#17, #18, #20, #22), mais o formato pela pilha da 005 (#21) e o fechamento; liberado na 1.6.0. 36 critérios atendidos, CA-15 parcial, CA-25 removido.

- **O que funcionou:** o semáforo e a `capacity` pararam de ser hipótese no próprio desenvolvimento — duas sessões rodando suítes ao mesmo tempo levaram a suíte de ~100 s para mais de 18 min, exatamente o caso que a Frente 1 resolve. A conferência critério a critério antes de liberar achou 6 critérios só parcialmente cobertos que os PRs davam como prontos.
- **O que não chegou (na 1.6.0):** o CA-15 na mediana. A meta foi escrita sem medir quanto da suíte é teste de fluxo integrado; o grafo está certo e conservador, e o limite está na forma dos testes.
- **CA-15 fechado depois (2026-11-22):** não precisou de spec nova nem de roteamento de tool no grafo. Medir antes de mexer (simulador sobre o grafo real) mostrou que o custo estava em testes que importavam o check inteiro para obter um resultado e em 11 chamadas ao git por check; os testes de fluxo de verdade continuam de fluxo.
- **Achados laterais corrigidos:** `nanoctl graph` quebrado na `main`; rota `/receipt` do runtime aceitando check forjado no corpo.
