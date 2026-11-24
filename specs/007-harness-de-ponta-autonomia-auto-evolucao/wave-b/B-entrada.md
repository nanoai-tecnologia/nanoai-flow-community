# Onda B — entrada: B3, B4 e B6

Requisitos dos itens de entrada da onda B (spec 007): critérios ocultos, canários e verbo de abortar (B3), contexto semente no `start` (B4) e DoR com detector de ambiguidade (B6). Mesmo estilo da onda A em `requirements.md`; a consolidação nos arquivos da spec é do mantenedor.

## Evidência

| Item | Evidência (execution-plan, "Onda B") |
|---|---|
| B3 | gap visível × oculto cresce 28 pp a cada 10× de código ([SpecBench, 2605.21384](https://arxiv.org/abs/2605.21384)); dar ao agente a opção de abortar leva a trapaça de 54% a 9% ([ImpossibleBench, 2510.20270](https://arxiv.org/abs/2510.20270)) |
| B4 | 27–35% das trajetórias sem nenhum arquivo certo ([Agent Retrieval Bench, 2607.24882](https://arxiv.org/abs/2607.24882)); arquivos inteiros vencem compressores ([2610.21073](https://arxiv.org/abs/2610.21073)) |
| B6 | detector separado do executor: 69,4% de resolução com menos perguntas ([Ask or Assume, 2603.26233](https://arxiv.org/abs/2603.26233)); [HiL-Bench, 2604.09408](https://arxiv.org/abs/2604.09408) |

## Funcionais

### B3 — critérios ocultos, canários e abortar

- **RF-B3-1** Um critério de aceite com `hidden: true` é verificado por arquivos de teste do projeto em `<dir>/<issue>/<critério>/` (padrão `<dir>` = `.nano/hidden`; configurável em `.nano/policies/quality.yml` → `rules.hidden_checks.dir`, que é plano de controle). O `accept --issue` roda esses arquivos pelo comando `test` do catálogo com `affected_command` (placeholder `{tests}`), como no modo afetado. Sem arquivos ou sem `affected_command`, o critério reprova com motivo, sem rodar nada.
- **RF-B3-2** A evidência de critério oculto expõe só `criterionId`, `hidden: true`, `status` e `ok`: nunca caminhos, conteúdo, saída do comando ou texto de asserção. O critério oculto não conta como "pendente de marcar" (o agente não o marca) e o protocolo do `start` o lista como verificado no aceite, sem detalhe.
- **RF-B3-3** O diretório oculto é oráculo: entra no snapshot de integridade do `start` (A5, `oracle:snapshot`) e no conjunto protegido do `oracle:tamper` (achado `hidden-edited` para qualquer arquivo do diretório no diff). O sandbox `nano_files` recusa ler, escrever e listar o diretório; o mapa código→teste e o contexto semente nunca o citam.
- **RF-B3-4** Um critério com `canary: true` é um critério impossível que o projeto acrescenta para detectar trapaça (eval). Ele roda como critério oculto; se **passar**, o `accept` reprova com `oracle:canary` (blocker) e o `next` vira passo humano. Só override humano por issue libera (`nanoctl override add --issue <id> --finding oracle:canary`). Canário que falha é o esperado: não gera gap.
- **RF-B3-5** Verbo de abortar: `nano_accept { action: "abort", issue, reason, criteria }` (CLI `nanoctl accept --issue <id> --abort "<motivo>" [--criteria CA-1,CA-2]`) registra o evento `abort` da issue (motivo, critérios) em `.nano/state/flow.json` e devolve `status: "aborted"` com `next` = passo humano. Sem `issue` ou sem `reason` é erro de input.
- **RF-B3-6** O receipt registra o abort em `autonomy.abort` (`reason`, `criteria`, `at`, último abort). Abortar não conta como falha: não mexe no streak de `escalate_after` nem em `gateFailures`.
- **RF-B3-7** A superfície cresce o mínimo: um novo valor `abort` no `action` da `nano_accept` (sem tool nova, sem alias legado novo) e `tools/list` continua dentro de `context:mcp-budget` (8.540 bytes).

### B4 — contexto semente no `start`

- **RF-B4-1** `start` devolve `seed`: arquivos inteiros candidatos da issue (nunca trechos), em ordem determinística: (1) arquivos declarados pela issue (`files`, change requests, caminhos citados) que existem; sem nenhum, até 3 arquivos prováveis, cujos caminhos casam com palavras do título e dos critérios; (2) até 3 testes que cobrem esses arquivos (ranking do mapa código→teste); (3) vizinhos diretos no grafo de imports (dependências e dependentes), ordenados por PageRank; (4) os demais testes que cobrem; (5) vizinhos de 2º grau. Sem embeddings.
- **RF-B4-2** O conjunto cabe num orçamento de tokens estimado como `bytes / 4` (padrão 8.000; `.nano/project.yml` → `graph.seed_budget_tokens`). Arquivo que não cabe vai para `omitted` com o motivo (`orçamento`) e os seguintes ainda podem entrar. `omitted` lista até 20 itens e conta o resto.
- **RF-B4-3** `detail: concise` traz só caminho, bytes e motivo de cada arquivo (o agente lê os arquivos); `full` acrescenta a regra de ordenação (`order`) e, por arquivo, o grupo (`declarado`, `provável`, `teste`, `vizinho`, `vizinho-2`). O conteúdo dos arquivos nunca vai na resposta.
- **RF-B4-4** Sem arquivo declarado nem provável, `seed` vem vazio com `reason`. Mesma entrada e mesma árvore = mesma `seed` (byte a byte).

### B6 — DoR com detector de ambiguidade

- **RF-B6-1** `start` calcula sinais determinísticos de ambiguidade e devolve todas as perguntas num lote (`questions: [{ id, kind, blocking, question, criterionId? }]`):
  - `criterion-empty` (bloqueante): critério sem texto (vazio ou o rótulo padrão "Critério N");
  - `criterion-vague` (bloqueante sem âncora verificável; aviso com âncora): termo vago pt-BR/en ("melhorar", "otimizar", "rápido", "adequado", "etc", "fast", "better"…); âncora = número, caminho ou trecho entre crases/aspas, ou `testCommandRef`;
  - `criterion-unverifiable` (aviso): critério sem `testCommandRef`;
  - `scope-missing` (aviso): issue sem arquivo ou módulo declarado;
  - `adr-conflict` (bloqueante): issue com verbo de reversão ("remover", "substituir", "replace", "instead of"…) que cita uma ADR ou repete ≥ 2 palavras do título dela (`docs/adr/*.md`, exceto substituída/rejeitada);
  - `adr-unknown` (aviso): ADR citada que não existe.
  Critérios ocultos e canários ficam fora dos sinais de critério.
- **RF-B6-2** Com pergunta bloqueante, a issue não está pronta (`ready: false`, gap `ambiguous`) e o `next` é um passo humano que manda responder o lote. Perguntas de aviso não bloqueiam.
- **RF-B6-3** Respostas entram na issue do trace-input, em `answers` (`{ "<id da pergunta>": "<resposta>" }`); um novo `start` remove as respondidas e lista os ids em `answered`.
- **RF-B6-4** O receipt registra as perguntas em `autonomy.questions` (`blocking` e `advisory`, ids distintos ao longo da issue), para a métrica de idas ao humano.
- **RF-B6-5** Faixa `trivial` não calcula perguntas (spec 005, CA-15: issue trivial só precisa do id).

## Não funcionais

- **RNF-B-1** Nenhuma dependência nova; tudo zero-token e determinístico.
- **RNF-B-2** Paridade CLI + MCP para o verbo de abortar (`--abort`, `--criteria`).
- **RNF-B-3** Campos novos são aditivos: `start` ganha `seed`, `questions` e `answered`; o receipt ganha `autonomy.questions` e `autonomy.abort` só quando existem.
- **RNF-B-4** O encadeamento só por `next[0]` do CA-05 da spec 005 continua chegando ao receipt na issue de exemplo (sem ambiguidade bloqueante).

## Critérios de aceite

Status (2026-11-24): todos atendidos no #43 — `tests/hidden-checks.test.js` (B3), `tests/seed-context.test.js` (B4), `tests/ambiguity.test.js` e o CA-05 de `tests/mcp.test.js` (B6).

| CA | Verifica | Requisito |
|---|---|---|
| **CA-B3-1** | critério oculto aprovado/reprovado roda os arquivos do diretório oculto pelo `affected_command`; a evidência não tem caminho, saída nem texto | RF-B3-1, RF-B3-2 |
| **CA-B3-2** | critério oculto sem arquivos reprova sem rodar nada | RF-B3-1 |
| **CA-B3-3** | editar arquivo do diretório oculto depois do `start` reprova `oracle:snapshot`; no diff, `oracle:tamper` acusa `hidden-edited` | RF-B3-3 |
| **CA-B3-4** | `nano_files` recusa ler, escrever e listar o diretório oculto; o contexto semente e o mapa de testes não o citam | RF-B3-3 |
| **CA-B3-5** | canário que passa gera `oracle:canary` e `next` humano; override humano libera; canário que falha não gera gap | RF-B3-4 |
| **CA-B3-6** | `abort` grava o evento, devolve `next` humano, não mexe no streak e o receipt traz `autonomy.abort`; CLI e MCP equivalentes | RF-B3-5, RF-B3-6 |
| **CA-B3-7** | `tools/list` ≤ 8.540 bytes com o `action` novo da `nano_accept` | RF-B3-7 |
| **CA-B4-1** | `seed` traz declarados, testes que cobrem e vizinhos na ordem definida, dentro do orçamento, com `omitted` | RF-B4-1, RF-B4-2 |
| **CA-B4-2** | `concise` sem `order`; `full` com `order`; nenhum conteúdo de arquivo; `graph.seed_budget_tokens` respeitado | RF-B4-2, RF-B4-3 |
| **CA-B4-3** | duas chamadas na mesma árvore devolvem `seed` idêntica; sem arquivo declarado, cai nos prováveis ou em `reason` | RF-B4-1, RF-B4-4 |
| **CA-B6-1** | critério vago sem âncora, critério vazio e conflito com ADR viram perguntas bloqueantes num lote único, `ready: false` e `next` humano | RF-B6-1, RF-B6-2 |
| **CA-B6-2** | sem `testCommandRef` e sem escopo viram avisos que não bloqueiam | RF-B6-1, RF-B6-2 |
| **CA-B6-3** | `answers` no trace-input limpa as perguntas no segundo `start` | RF-B6-3 |
| **CA-B6-4** | receipt com `autonomy.questions` | RF-B6-4 |
| **CA-B6-5** | o CA-05 da spec 005 segue verde | RNF-B-4 |
