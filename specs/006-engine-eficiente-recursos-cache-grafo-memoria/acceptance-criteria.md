# Critérios de aceite — engine eficiente

## Frente 1 — recursos

- [x] CA-01 `capacity` devolve CPU ocupada > 0 sob carga sintética no Windows (onde `loadavg` é zero) e no Linux.
- [x] CA-02 Recomendações seguem a fórmula do contrato; teste com entradas fixas (memória, CPU, histórico) cobre limites: memória abaixo da reserva → todos os valores = 1.
- [x] CA-03 Duas sessões disparando `test` (`heavy: true`) com `maxHeavyCommands = 1` executam em série; a segunda reporta `queuedMs > 0`.
- [x] CA-04 Vaga de PID morto é recuperada na próxima aquisição; vaga com prazo vencido também.
- [x] CA-05 Timeout de fila falha com mensagem listando quem ocupa as vagas.
- [x] CA-06 `parallel: true` com 3 filhos pesados e 2 vagas nunca roda 3 ao mesmo tempo.
- [x] CA-07 Diretório de vagas sem permissão de escrita: comando roda com `slot.degraded: true`, sem travar.
- [x] CA-08 Processos de agente só são contados quando declarados em `project.yml`; sem declaração, `agents: null` com motivo.

## Frente 2 — cache

- [x] CA-09 Gate `context:cache-stable` reprova arquivo emitido contendo data ISO, UUID ou caminho absoluto; passa após remoção; allowlist funciona.
- [x] CA-10 Duas execuções de `emit` sem mudança de fonte geram bytes idênticos.
- [x] CA-11 `receipt stats` mostra taxa de cache por tarefa quando há `usage` com `cacheRead`.

## Frente 3 — grafo

- [x] CA-12 Grafo do repo do engine contém as arestas de import de `src/core/*.js` (teste de amostra com 10 arestas conhecidas).
- [x] CA-13 Alterar 1 arquivo reconstrói só esse nó (contagem de arquivos relidos = 1).
- [x] CA-14 `impact src/core/runner.js` inclui `tests/runtime.test.js` e os testes que importam `runner.js` direta ou transitivamente.
- [ ] CA-15 `check --affected` com mudança em 1 arquivo de `src/core` roda subconjunto e reduz o tempo do gate `test` em ≥ 60% vs suíte completa (medição registrada no ExecPlan).
  - **Parcial (2026-11-21).** O mecanismo está entregue e testado; a meta de −60% vale para 31–34 dos 113 arquivos de `src/core` (antes da refatoração de fechamento: 1 de 103), com mediana de corte de 29–38% (antes: 25%). Os testes de fluxo integrado e a superfície MCP alcançam `flow.js` (80 de 113 arquivos), então a meta na mediana exige trocar testes de fluxo por testes de unidade: follow-up em spec própria. Medição e simulações no ExecPlan.
- [x] CA-16 Mudança em `package.json`, lockfile, `commands.yml` ou policies força suíte completa com `fallbackReason`.
- [x] CA-17 Com `require_verification_proof` ligado, receipt verde só com `--affected` não é prova (`verificationProof.proven: false`, motivo explícito); o mesmo receipt com `affected.mode: "full"` é.

## Frente 4 — memória

- [x] CA-18 Receipt com `decisions` renderiza as decisões em `agent-decisions.md`; sem `decisions`, arquivo diz explicitamente que nenhuma decisão foi registrada.
- [x] CA-19 `memory build` é determinístico (duas execuções = mesmos bytes) e detecta falha recorrente (≥ 3 em 30 dias) com a correção associada.
- [x] CA-20 Entrada com arquivo removido vira `stale` e sai do `index.md`.
- [x] CA-21 `index.md` ≤ 60 linhas; texto emitido aponta para ele em ≤ 120 caracteres.

## Frente 5 — formato

- [x] CA-22 Receipt em `receipts.jsonl` ocupa ≤ 20% dos bytes do receipt em pasta atual (medido no repo do engine).
- [x] CA-23 stdout truncado às últimas 40 linhas com `omittedLines` correto; `detail: "full"` traz tudo.
- [x] CA-24 `receipt migrate` é idempotente e não apaga pastas.
- CA-25 (removido com o experimento de formato tabular; ver ExecPlan).

## Emendas do blueprint

- [x] CA-31 Em máquina com muita memória livre, `maxSessions` não passa de `supervised_sessions_cap` e o `why` diz que o teto humano valeu.
- [x] CA-32 Com `provider_limits` declarado mais baixo que a capacidade local, as recomendações seguem o limite do provedor; sem declaração, o `why` avisa.
- [x] CA-33 Com `local_model` declarado, `capacity` sugere `OLLAMA_NUM_PARALLEL` coerente com a memória livre (teste com entradas fixas, inclusive valor 1 quando só cabe um slot).
- [x] CA-34 `context:budget` reprova `AGENTS.md` emitido com mais de 100 linhas e skill com 4 módulos; passa no próprio repo.
- [x] CA-35 `nano_start` de uma issue que toca `src/core/runner.js` lista `tests/runtime.test.js` em `tests`.
- [x] CA-36 `map` respeita `map_budget_tokens` (estimativa caracteres/3,2) e é determinístico.
- [x] CA-37 Duas execuções de `memory build` com um receipt novo entre elas só acrescentam ou ajustam entradas; nenhuma entrada anterior some sem estar `stale`.
- [x] CA-38 Entrada nova da memória não aparece em `rules.md`/skill emitidos sem aprovação registrada.

## Transversal

- [x] CA-26 Zero dependência nova; paridade CLI+MCP; neutralidade verde.
- [x] CA-27 Suíte, coverage e gates verdes sem relaxar thresholds (inclui `language-gate` e `package-gate`).
- [x] CA-28 `check` com `parallel: true` e reuso: um comando pesado reaproveitado não pega vaga (contagem de vagas adquiridas = comandos pesados realmente executados).
- [x] CA-29 `nano_rank_candidates` com 3 candidatos e comandos do projeto, com `maxHeavyCommands = 1`, executa os comandos pesados em série.
- [x] CA-30 Com `receipt.layout: jsonl`, `verificationProof` encontra o receipt mais recente e dá o mesmo resultado que no layout `dir`.
