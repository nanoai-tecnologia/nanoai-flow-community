# Plano de execução — engine eficiente

> Documento vivo. Use em mudanças complexas ou longas e mantenha as seções atualizadas.

## Propósito

Depois desta mudança, várias sessões e worktrees rodando o Nano Engine na mesma máquina não a travam: comandos pesados entram em fila, e o agente consulta a capacidade antes de abrir sessões/subagents. O contexto emitido fica estável para o cache de prompt, o `check` roda só os testes afetados durante o desenvolvimento (a suíte completa continua sendo a prova de conclusão), o repositório ganha memória versionada destilada dos receipts, e receipts ficam pequenos.

## Progresso

- [x] (2026-11-21) Análise e medições de baseline na linha `nano-flow`.
- [x] (2026-11-21) Spec 006 escrita na linha `nano-flow`.
- [x] (2026-11-21) ADR 0008 do umbrella: spec trazida para a Community (ADR 0008 §7 item 2) e ajustada ao que já existe (ver "Removido ou trocado").
- [ ] Work item + 5 issues (uma por frente).
- [ ] **Marco 1 — recursos** (maior urgência: evita travar a máquina): `src/core/capacity.js` (medição + fórmula), `src/core/slots.js` (semáforo), integração em `runner.js` (`runCommand`, `runParallel`, sem vaga para resultado reaproveitado), `heavy` em `commands.js`/templates, `runs.jsonl`, parâmetro `resources` em `nano_inspect_project`/`inspect`. CA-01..CA-08, CA-28.
- [ ] **Marco 2 — formato** (barato, destrava stats e memória): `receipts.jsonl`, truncamento de stdout, `receipt migrate`, `decisions` no receipt, `verificationProof` lendo o layout configurado. CA-18, CA-22..CA-24, CA-30.
- [ ] **Marco 3 — cache**: gate `context:cache-stable`, teste de determinismo do `emit`, taxa de cache no `stats` (após spec 005 Marco 3). CA-09..CA-11.
- [ ] **Marco 4 — grafo + testes afetados**: extração de imports nos analyzers, `src/core/graph.js`, `check --affected`, `verificationProof` recusando execução só com afetados, ligação com `tier`. Antes: confirmar motivo do `--test-concurrency=1`. CA-12..CA-17, CA-29.
- [ ] **Marco 5 — memória do repositório**: `src/core/memory.js`, `memory build`, `index.md`, expiração. CA-19..CA-21.

## Emendas do blueprint (2026-11-21)

Fonte: blueprint `docs/strategy/2026-11-blueprint-melhor-do-mercado.md` do umbrella `nanoai-flow` (branch `docs/blueprint-2026-melhor-do-mercado`), seções 2 e 3 (P3, P4, P5, P6).

- **Frente 5 (§2, "Ideia de formato tabular"):** removido o experimento `format: "table"`/TOON (escopo item 9, RF-30, CA-25, antigo Marco 6). TOON economizou até 18% de tokens mas custou ~9 pp de acerto e quebrou chamadas paralelas de tools (arXiv 2605.29676). JSON compacto fica.
- **Frente 2 (P3):** gate `context:budget` — `AGENTS.md`/`CLAUDE.md` ≤ ~100 linhas como índice, skills ≤ 3 módulos (RF-14a, CA-34). Entra no Marco 3.
- **Frente 3 (P4):** o grafo gera o mapa código→teste entregue no `start` (TDAD: regressões de 6,08% para 1,82%) e um mapa do repositório ranqueado com orçamento fixo de tokens (RF-20a, RF-20b, CA-35, CA-36). Entra no Marco 4.
- **Frente 4 (P5):** memória só por atualização incremental, de sucessos e falhas; nenhuma entrada vira regra emitida sem gate ou aprovação humana (RF-22, RF-26a, CA-37, CA-38). Entra no Marco 5.
- **Frente 1 (P6):** recomendação limitada a 3–4 sessões supervisionadas; cota/rate limit do provedor como segundo teto; sugestão de `OLLAMA_NUM_PARALLEL` pela memória livre quando houver modelo local declarado (RF-04a..RF-04c, CA-31..CA-33). Entra no Marco 1.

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

(preencher ao concluir)
