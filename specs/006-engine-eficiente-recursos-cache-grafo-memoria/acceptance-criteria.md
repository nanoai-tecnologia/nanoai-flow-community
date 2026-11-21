# Critérios de aceite — engine eficiente

## Frente 1 — recursos

- [ ] CA-01 `capacity` devolve CPU ocupada > 0 sob carga sintética no Windows (onde `loadavg` é zero) e no Linux.
- [ ] CA-02 Recomendações seguem a fórmula do contrato; teste com entradas fixas (memória, CPU, histórico) cobre limites: memória abaixo da reserva → todos os valores = 1.
- [ ] CA-03 Duas sessões disparando `test` (`heavy: true`) com `maxHeavyCommands = 1` executam em série; a segunda reporta `queuedMs > 0`.
- [ ] CA-04 Vaga de PID morto é recuperada na próxima aquisição; vaga com prazo vencido também.
- [ ] CA-05 Timeout de fila falha com mensagem listando quem ocupa as vagas.
- [ ] CA-06 `parallel: true` com 3 filhos pesados e 2 vagas nunca roda 3 ao mesmo tempo.
- [ ] CA-07 Diretório de vagas sem permissão de escrita: comando roda com `slot.degraded: true`, sem travar.
- [ ] CA-08 Processos de agente só são contados quando declarados em `project.yml`; sem declaração, `agents: null` com motivo.

## Frente 2 — cache

- [ ] CA-09 Gate `context:cache-stable` reprova arquivo emitido contendo data ISO, UUID ou caminho absoluto; passa após remoção; allowlist funciona.
- [ ] CA-10 Duas execuções de `emit` sem mudança de fonte geram bytes idênticos.
- [ ] CA-11 `receipt stats` mostra taxa de cache por tarefa quando há `usage` com `cacheRead`.

## Frente 3 — grafo

- [ ] CA-12 Grafo do repo do engine contém as arestas de import de `src/core/*.js` (teste de amostra com 10 arestas conhecidas).
- [ ] CA-13 Alterar 1 arquivo reconstrói só esse nó (contagem de arquivos relidos = 1).
- [ ] CA-14 `impact src/core/runner.js` inclui `tests/runtime.test.js` e os testes que importam `runner.js` direta ou transitivamente.
- [ ] CA-15 `check --affected` com mudança em 1 arquivo de `src/core` roda subconjunto e reduz o tempo do gate `test` em ≥ 60% vs suíte completa (medição registrada no ExecPlan).
- [ ] CA-16 Mudança em `package.json`, lockfile, `commands.yml` ou policies força suíte completa com `fallbackReason`.
- [ ] CA-17 Com `require_verification_proof` ligado, receipt verde só com `--affected` não é prova (`verificationProof.proven: false`, motivo explícito); o mesmo receipt com `affected.mode: "full"` é.

## Frente 4 — memória

- [ ] CA-18 Receipt com `decisions` renderiza as decisões em `agent-decisions.md`; sem `decisions`, arquivo diz explicitamente que nenhuma decisão foi registrada.
- [ ] CA-19 `memory build` é determinístico (duas execuções = mesmos bytes) e detecta falha recorrente (≥ 3 em 30 dias) com a correção associada.
- [ ] CA-20 Entrada com arquivo removido vira `stale` e sai do `index.md`.
- [ ] CA-21 `index.md` ≤ 60 linhas; texto emitido aponta para ele em ≤ 120 caracteres.

## Frente 5 — formato

- [ ] CA-22 Receipt em `receipts.jsonl` ocupa ≤ 20% dos bytes do receipt em pasta atual (medido no repo do engine).
- [ ] CA-23 stdout truncado às últimas 40 linhas com `omittedLines` correto; `detail: "full"` traz tudo.
- [ ] CA-24 `receipt migrate` é idempotente e não apaga pastas.
- [ ] CA-25 (removido com o experimento de formato tabular; ver ExecPlan).

## Emendas do blueprint

- [ ] CA-31 Em máquina com muita memória livre, `maxSessions` não passa de `supervised_sessions_cap` e o `why` diz que o teto humano valeu.
- [ ] CA-32 Com `provider_limits` declarado mais baixo que a capacidade local, as recomendações seguem o limite do provedor; sem declaração, o `why` avisa.
- [ ] CA-33 Com `local_model` declarado, `capacity` sugere `OLLAMA_NUM_PARALLEL` coerente com a memória livre (teste com entradas fixas, inclusive valor 1 quando só cabe um slot).
- [ ] CA-34 `context:budget` reprova `AGENTS.md` emitido com mais de 100 linhas e skill com 4 módulos; passa no próprio repo.
- [ ] CA-35 `nano_start` de uma issue que toca `src/core/runner.js` lista `tests/runtime.test.js` em `tests`.
- [ ] CA-36 `map` respeita `map_budget_tokens` (estimativa caracteres/3,2) e é determinístico.
- [ ] CA-37 Duas execuções de `memory build` com um receipt novo entre elas só acrescentam ou ajustam entradas; nenhuma entrada anterior some sem estar `stale`.
- [ ] CA-38 Entrada nova da memória não aparece em `rules.md`/skill emitidos sem aprovação registrada.

## Transversal

- [ ] CA-26 Zero dependência nova; paridade CLI+MCP; neutralidade verde.
- [ ] CA-27 Suíte, coverage e gates verdes sem relaxar thresholds (inclui `language-gate` e `package-gate`).
- [ ] CA-28 `check` com `parallel: true` e reuso: um comando pesado reaproveitado não pega vaga (contagem de vagas adquiridas = comandos pesados realmente executados).
- [ ] CA-29 `nano_rank_candidates` com 3 candidatos e comandos do projeto, com `maxHeavyCommands = 1`, executa os comandos pesados em série.
- [ ] CA-30 Com `receipt.layout: jsonl`, `verificationProof` encontra o receipt mais recente e dá o mesmo resultado que no layout `dir`.
