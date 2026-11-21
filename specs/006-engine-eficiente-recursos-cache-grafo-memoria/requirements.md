# Requisitos — engine eficiente

## Funcionais

### Frente 1 — recursos da máquina

- **RF-01** `capacity` mede: núcleos lógicos, `availableParallelism`, memória total e livre, CPU ocupada (% amostrada em 2 leituras de `os.cpus()` com intervalo de 500 ms), plataforma.
- **RF-02** `capacity` conta processos de agente ativos e a memória somada deles, a partir de nomes declarados em `.nano/project.yml` (`resources.agent_processes`), sem nome de host embutido no engine. Sem declaração: campo `null` com motivo.
- **RF-03** `capacity` lê o custo histórico por comando (duração p50/p95 e pico de memória livre consumida) do histórico de execuções do runner.
- **RF-04** `capacity` recomenda `maxSessions`, `maxSubagents`, `maxHeavyCommands` com a fórmula do contrato, reservando `max(20% da RAM, 2 GB)` e 25% da CPU; cada número vem com `why` curto.
- **RF-04a** `maxSessions` nunca passa do teto humano `resources.supervised_sessions_cap` (padrão 4; faixa aceita 3–4): acima disso a pessoa só meio supervisiona, independente do hardware.
- **RF-04b** Cota e rate limit do provedor são o segundo teto: quando o projeto declara `resources.provider_limits` (requisições ou tokens por minuto), `maxSessions` e `maxSubagents` respeitam o menor dos dois e o `why` diz qual teto valeu. Sem declaração, o `why` avisa que o limite do provedor não foi considerado.
- **RF-04c** Com modelo local declarado (`resources.local_model: { memory_mb, context_tokens, kv_mb_per_slot }`), `capacity` sugere `OLLAMA_NUM_PARALLEL` (ou o equivalente do runtime local) pela memória livre acima da reserva; o engine só recomenda, não altera variável de ambiente.
- **RF-05** Comandos em `.nano/commands.yml` aceitam `heavy: true` e `weight` (vagas consumidas, padrão 1). `test`, `coverage`, `build` e `e2e` do template nascem `heavy: true`.
- **RF-06** O runner pega vaga antes de executar comando pesado. Vagas vivem num diretório de usuário (`resources.slots_dir`, padrão no home do usuário), compartilhado entre sessões e worktrees. Total de vagas = `maxHeavyCommands`, recalculado a cada aquisição.
- **RF-07** Vaga = arquivo com PID, host, comando, raiz do projeto e prazo. Vaga com PID morto ou prazo vencido é removida por quem tentar adquirir. Liberação em `finally` e em sinal de término.
- **RF-08** Sem vaga, o comando espera em fila com backoff até `resources.queue_timeout_seconds` (padrão 600); estourando, falha com mensagem que diz quem ocupa as vagas. Resultado do comando inclui `queuedMs`.
- **RF-09** `parallel: true` (spec 004) respeita o semáforo: filhos pesados não excedem as vagas. Resultado reaproveitado pelo reuso entre gates (ADR 0007 do umbrella) não pega vaga.
- **RF-10** Cada execução registra duração, código e memória livre antes/depois em `.nano/cache/runs.jsonl` (fora do git), alimentando o RF-03.
- **RF-11** O texto emitido orienta o agente, em ≤ 200 caracteres, a consultar `capacity` antes de abrir várias sessões/subagents.

### Frente 2 — cache de prompt

- **RF-12** Gate `context:cache-stable` varre os arquivos emitidos e reprova data/hora ISO, UUID, hash ≥ 12 hex, caminho absoluto e marcadores de contador; allowlist explícita em `.nano/policies/quality.yml`.
- **RF-13** `emit` é determinístico: duas execuções sem mudança de fonte produzem bytes idênticos (teste).
- **RF-14** `receipt stats` (spec 005) reporta taxa de cache por tarefa e por sessão; abaixo do alvo, `doctor` lista causas prováveis verificáveis (arquivo emitido alterado no período, tools/list alterado entre versões).

- **RF-14a** Gate `context:budget` reprova `AGENTS.md`/`CLAUDE.md` emitidos acima de `context_budget.max_lines` (padrão 100) e skill com mais de `context_budget.max_skill_modules` (padrão 3) módulos; limites e allowlist em `.nano/policies/quality.yml`.

### Frente 3 — grafo de código

- **RF-15** O engine extrai arestas de import para JS/TS, Python, PHP, Go e Java usando os analyzers existentes; linguagens sem suporte entram como nós sem aresta.
- **RF-16** Grafo persistido em `.nano/cache/graph.json` com hash por arquivo; reconstrução incremental só dos arquivos alterados.
- **RF-17** Consultas: `deps <arquivo>`, `dependents <arquivo>`, `impact <arquivo|diff>` (fecho transitivo de dependentes, com profundidade). Saída compacta, limitada (padrão 50 itens + contagem do restante).
- **RF-18** `check --affected` calcula, a partir do diff contra a base, os arquivos de teste alcançáveis no grafo e roda só eles; roda a suíte completa quando: arquivo do diff fora do grafo, mudança em config/lockfile/`commands.yml`/policies, ou grafo inválido.
- **RF-19** O receipt registra `affected: { mode, tests, fallbackReason }` para auditoria. `verificationProof` (gate de verificação existente, policy `require_verification_proof`) só aceita receipt com `affected` ausente ou `mode: "full"`: execução só de afetados nunca é prova de conclusão. Sem policy nova.
- **RF-20** `impact` alimenta a faixa da spec 005: dependentes transitivos acima de `ceremony.yml: max_dependents` sobem a faixa mínima.

- **RF-20a** `nano_start` devolve `tests` com os arquivos de teste que alcançam, pelo grafo, os arquivos declarados ou prováveis da issue (até 20 + contagem do restante); sem grafo, campo ausente com motivo.
- **RF-20b** Consulta `map`: mapa do repositório ranqueado por centralidade no grafo (arquivos e símbolos exportados), cortado num orçamento fixo de tokens (`graph.map_budget_tokens`, padrão 1.000).

### Frente 4 — memória do repositório

- **RF-21** Receipt aceita `decisions[]` (`{ what, why, files[] }`) fornecido pelo agente; `agent-decisions.md` renderiza as decisões em vez de texto fixo.
- **RF-22** `nanoctl memory build` atualiza `.nano/memory/entries.jsonl` de forma incremental (acrescenta e ajusta entradas; nunca reescreve a memória inteira) e determinística, a partir de sucessos e falhas reais: decisões dos receipts, overrides (`history`), gates que falharam ≥ 3 vezes em 30 dias com a correção que os fez passar.
- **RF-23** `.nano/memory/index.md` resume as entradas mais relevantes (recorrência × recência) em ≤ 60 linhas, cada linha com ponteiro para a entrada.
- **RF-24** Entrada cujo caminho referenciado não existe mais é marcada `stale` e sai do índice.
- **RF-25** O índice não entra no texto emitido; o texto emitido só aponta para ele (≤ 120 caracteres).
- **RF-26a** Nenhuma entrada da memória vira regra emitida (`rules.md`, skill, policy) sem passar por gate ou aprovação humana registrada; o `memory build` só propõe.
- **RF-26** Memória é versionada no git (compartilhada pelo time e por qualquer host); nenhum dado pessoal ou conteúdo de mensagem do agente além do que ele declarou em `decisions`.

### Frente 5 — formato

- **RF-27** Cada receipt anexa uma linha compacta em `.nano/receipts/receipts.jsonl`; pastas por receipt continuam opcionais (`receipt.layout: jsonl | dir | both`, padrão `jsonl`).
- **RF-28** stdout/stderr de comando no receipt e na resposta MCP são truncados às últimas 40 linhas por comando, com `omittedLines`; saída completa só com `detail: "full"`.
- **RF-29** `stats` (spec 005) e `memory build` leem `receipts.jsonl` em streaming.
- **RF-29a** `verificationProof` lê o receipt mais recente no layout configurado (última linha de `receipts.jsonl` em `jsonl`, pasta em `dir`); trocar o layout não pode fazer a prova sumir nem aparecer.
- **RF-30** (removido) O experimento `format: "table"`/TOON saiu da spec: custa ~9 pp de acerto em agentes (arXiv 2605.29676). A saída para o modelo é JSON compacto.

## Não funcionais

- **RNF-01 Zero-token** e **zero dependência nova**.
- **RNF-02 Multiplataforma:** Windows, Linux, macOS; testes cobrem a ausência de `loadavg` no Windows.
- **RNF-03 Fail-open seguro:** falha ao ler capacidade ou vagas nunca bloqueia comando leve; comando pesado sem diretório de vagas gravável roda com aviso (não trava o trabalho).
- **RNF-04 Desempenho:** `capacity` < 700 ms (inclui amostra de 500 ms); grafo incremental < 1 s para 1 arquivo alterado em repo de 5.000 arquivos; aquisição de vaga livre < 50 ms.
- **RNF-05 Neutralidade:** nomes de processo, diretórios e limites vêm de configuração; nenhum host no core.
- **RNF-06 Portabilidade do receipt:** sem caminho absoluto; vagas e cache ficam fora do receipt.

## Regras de negócio

- Semáforo coordena só comandos executados pelo engine; não mata nem pausa processos alheios.
- Recomendação de capacidade é conselho; o semáforo é a garantia.
- `--affected` nunca substitui a suíte completa como prova de conclusão (gate de verificação).
- `nano_rank_candidates` com comandos do projeto passa pelo mesmo semáforo; o engine não abre mais candidatos do que o host pedir.
