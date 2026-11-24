# Onda C — C2: decomposição em DAG, worktrees paralelas e integração verificada

Requisitos e critérios de aceite do marco C2 da spec 007. Consolidação nos arquivos da spec é humana.

## Evidência

| Evidência | O que vira requisito |
|---|---|
| CAID — "Effective Strategies for Asynchronous Software Engineering Agents" ([2603.21489](https://arxiv.org/abs/2603.21489)): +25,6 pontos no PaperBench e +14,7 no Commit0 com um gerente que monta o grafo de dependências, subtarefas em worktrees isoladas e integração por merge verificado por teste | `decompose` devolve um DAG com dono exclusivo por arquivo; o plano agenda ondas independentes, cada subtarefa na sua branch e worktree; a integração faz merge em ordem topológica e roda o check depois de cada merge. |
| Regra 7 do contrato (`.nano/model/rules.md`) | Uma issue, uma branch, uma worktree e uma responsabilidade por executor; o engine nunca dispara agentes, só entrega o plano. |

## Modelo

Subtarefa é uma issue do `trace-input` com `parent: <id da issue mãe>`. Campos lidos:

- `files`: globs que a subtarefa possui (obrigatório);
- `dependsOn`: ids de subtarefas irmãs que precisam vir antes (opcional);
- `acceptance`: refs de critérios (da mãe ou da própria subtarefa); sem o campo, valem os ids dos `acceptanceCriteria` da subtarefa.

O plano fica em `.nano/state/dag/<issue-mãe>.json` (local, fora do git) e registra a base (`HEAD` no momento do `decompose`).

## Requisitos

- **RF-C2-1** `decompose` de uma issue do `trace-input` que tem subtarefas devolve um plano DAG: cada subtarefa com `id`, `title`, `files`, `dependsOn`, `acceptance`, `branch` e `worktree`. Sem subtarefas (ou sem `trace-input`), o comportamento anterior continua (seis work items padrão).
- **RF-C2-2** Dono exclusivo por arquivo: um arquivo (do repositório ou caminho literal declarado) casado pelos globs de duas ou mais subtarefas é conflito. O plano lista cada conflito (`file`, `subtasks`), fica `blocked`, não agenda ondas e o `next` pede decisão humana.
- **RF-C2-3** Dependências inferidas pelo grafo de imports: se um arquivo de B importa (direta ou transitivamente) um arquivo de A, B depende de A. Somam-se às explícitas; cada aresta diz a origem (`explicit` ou `import a → b`).
- **RF-C2-4** Ciclo de dependências (explícito ou inferido) é erro com a cadeia (`A → B → A`) e a origem de cada aresta. `dependsOn` que não é subtarefa irmã e subtarefa sem `files` deixam o plano `blocked` com o motivo.
- **RF-C2-5** Agendamento: ondas em ordem topológica; cada onda só tem subtarefas cujas dependências estão em ondas anteriores, e cabe na capacidade da máquina — largura = `min(maxSubagents, maxHeavyCommands)` do `capacity` (mínimo 1). O plano registra a largura e de onde ela veio.
- **RF-C2-6** Nome de branch e worktree de cada subtarefa são os mesmos que `nano_plan { action: "worktree", type: "feat", id, title }` cria. O engine não cria as worktrees das subtarefas nem dispara agentes: o host executa o plano.
- **RF-C2-7** O `next` do `decompose` lista a primeira onda: um passo `nano_plan { action: "worktree" }` por subtarefa (até o limite de 3 passos do `next`); a onda inteira está em `plan.waves[0]`.
- **RF-C2-8** Integração: `nano_check { action: "integrate", issue: <mãe> }` (CLI `nanoctl check --integrate --issue <mãe>`) cria (ou retoma) a branch `feat/<mãe>-integration` numa worktree própria (`.worktrees/integration-<mãe>`) a partir da base do plano, e integra as subtarefas prontas em ordem topológica. Pronta = branch existe e tem commit à frente da base; subtarefa já integrada é pulada; subtarefa sem branch, sem commit ou com dependência não integrada fica `pending` com o motivo.
- **RF-C2-9** Cada merge é seguido do check dos afetados (`affected`, base = antes do merge); ao fim, o check completo. Conflito de merge ou check vermelho: a integração para, diz a subtarefa (no check completo, as subtarefas integradas), a etapa (`merge`, `affected`, `full`), os arquivos e os gates que falharam; conflito e check dos afetados vermelho são desfeitos só na worktree de integração (ela fica no último ponto verde). Nenhuma correção automática.
- **RF-C2-10** A integração nunca muda a branch nem a árvore do checkout atual do usuário, nunca faz push e nunca faz merge em produção. Verde, o `next` é humano: abrir o PR da branch de integração para revisão.
- **RF-C2-11** `check --issue <subtarefa>` (em qualquer worktree do repositório) reporta como gate `agents:scope:<subtarefa>` os arquivos alterados desde a base do plano (commits, índice, árvore e arquivos novos) fora dos globs da subtarefa. Arquivos em `.nano/` (estado e evidência do engine) ficam de fora.
- **RF-C2-12** Superfície: nenhum parâmetro novo no `tools/list` e nenhuma tool legada nova; só o valor `integrate` no enum de `nano_check`, que roda a tool legada `nano_run_check` com a flag `integrate` (mesmo padrão do `abort` em `nano_accept`). O orçamento `context:mcp-budget` (8.540 bytes) continua verde.

## Critérios de aceite

Status (2026-11-24): todos atendidos no #48 — `tests/dag.test.js`, `tests/dag-integrate.test.js`.

- [x] **CA-C2-1** Três subtarefas (A, B importa A, C independente) geram um plano `ready` com B dependendo de A pela aresta de import, `acceptance` de cada uma e branch/worktree iguais aos de `createWorktree`.
- [x] **CA-C2-2** Globs sobrepostos (inclusive caminho literal novo casado pelo glob de outra subtarefa) geram `blocked` com os conflitos e `next` humano; sem ondas.
- [x] **CA-C2-3** Ciclo explícito e ciclo inferido pelo grafo são erro com a cadeia; `dependsOn` desconhecido e subtarefa sem `files` geram `blocked` com o motivo.
- [x] **CA-C2-4** Ondas respeitam a ordem topológica e a largura de capacidade (largura 1 serializa; largura 2 agrupa independentes); a largura vem de `min(maxSubagents, maxHeavyCommands)`.
- [x] **CA-C2-5** `next` do `decompose` traz a primeira onda como passos `nano_plan { action: "worktree" }` (MCP) com o CLI equivalente; issue sem subtarefas mantém os seis work items.
- [x] **CA-C2-6** Integração com repositório git real: subtarefas prontas entram em ordem topológica na branch de integração, com check dos afetados depois de cada merge e completo no fim; a branch e o `HEAD` do checkout do usuário não mudam; nenhum remoto é tocado.
- [x] **CA-C2-7** Check vermelho depois de um merge para a integração, nomeia a subtarefa, a etapa, os arquivos e os gates, e a worktree de integração volta ao último ponto verde; conflito de merge faz o mesmo na etapa `merge`.
- [x] **CA-C2-8** Subtarefa sem branch fica `pending` e as que dependem dela também; rodar de novo retoma e pula o que já foi integrado.
- [x] **CA-C2-9** `check --issue <subtarefa>` reprova `agents:scope:<subtarefa>` com o arquivo alterado fora dos globs (commit, índice, árvore e arquivo novo) e aprova quando tudo está dentro; issue que não é subtarefa não ganha o gate.
- [x] **CA-C2-10** `tools/list` só ganha `integrate` no enum de `nano_check` e fica dentro de 8.540 bytes; `nano_check { action: "integrate" }` e `nanoctl check --integrate` chegam à integração.
