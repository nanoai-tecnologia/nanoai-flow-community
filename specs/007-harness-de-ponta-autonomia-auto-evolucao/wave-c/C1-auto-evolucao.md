# Onda C — C1: ciclo de auto-evolução

Requisitos e critérios de aceite do marco C1 da spec 007 ("Ciclo de auto-evolução (C1)", fitness e "O que continua humano" em `spec.md`). Mesmo estilo dos arquivos de `wave-b/`; a consolidação nos arquivos da spec é do mantenedor.

O engine continua zero-token: **mede, julga e registra**. Quem implementa a proposta é o agente do host; quem faz merge, release e qualquer mudança no plano de controle é humano.

## Evidência (do `execution-plan.md`, "Onda C")

| Referência | O que mostrou | O que vira requisito |
|---|---|---|
| [AHE, 2604.25850](https://arxiv.org/abs/2604.25850) | harness que evolui sozinho: 69,7% → 77,0%; o ganho veio de tools, middleware e memória | o ciclo propõe mudança de harness a partir de sinais medidos, não de texto livre |
| [Self-Harness, 2606.09498](https://arxiv.org/abs/2606.09498) | ganho também no held-out | a fitness olha primeiro o held-out e qualquer regressão por tarefa |
| [MOSS, 2605.22794](https://arxiv.org/abs/2605.22794) | veredito determinístico + consentimento humano | veredito calculado pelo engine; aplicar ou reverter é passo humano |
| [DGM, 2505.22954](https://arxiv.org/abs/2505.22954) | linhagem de variantes; apagou os marcadores do próprio detector | `variants.jsonl` com linhagem e rejeitadas; mudança na própria fitness, no eval ou nos oráculos nunca é plano de dados |
| [2610.34938](https://arxiv.org/abs/2610.34938) | 4 de 7 mudanças propostas por retrospectiva não ajudaram | toda proposta nasce com predição falsificável; predição errada recomenda reverter |
| [2605.30621](https://arxiv.org/abs/2605.30621) | quem propõe pode ser barato; medir com o modelo-alvo | o engine não chama modelo; a medida vem dos receipts e do eval do projeto |

## Funcionais

### Sinais e gaps (`evolve scan`)

- **RF-C1-1** `nanoctl evolve scan [--top N]` (MCP: `nano_receipt { action: "evolve" }`, sem `issue`) lê, sem chamar modelo: receipts (`readReceipts`, com `checks[].failureClass`, `commands`, `autonomy`, `harness` e a saída das falhas na linha), `.nano/cache/runs.jsonl`, `.nano/state/failures.jsonl` (assinaturas B8), a memória do repositório (`.nano/memory/entries.jsonl`) e, se declarado em `.nano/project.yml` → `evolution.eval_results`, o `matrix.json` do eval (formato de `tools/stats.mjs` do repositório do eval: `baseline`, `engines`, `groups[].metrics`, `comparisons[{ task, metric, candidate, verdict, delta }]`, `warnings`).
- **RF-C1-2** Falhas viram grupos por assinatura: a do B8 (`signatureOf`: gate + teste/linha de erro normalizados) quando há saída; senão gate + mensagem normalizada (números → `#`). Falha de infraestrutura nunca entra. A mesma falha vista no `failures.jsonl` e no receipt do mesmo estado (`issue` + assinatura + `stateId`) conta uma vez.
- **RF-C1-3** Um grupo só vira gap depois de **reproduzido**: ocorrências em pelo menos `evolution.min_occurrences` estados distintos (padrão 2). Ordenação: `score = frequência × custo × tendência`, com frequência = ocorrências; custo = p50 em segundos (mínimo 1) dos comandos do catálogo que falharam nesse grupo, medido no `runs.jsonl`; tendência = `(ocorrências na última janela + 1) / (ocorrências na janela anterior + 1)`, janela = `evolution.window_days` (padrão 14).
- **RF-C1-4** Auto-inspeção (cada tipo é **um** gap agrupado, com a lista de itens):
  - `gate-never-exercised`: gate que rodou em ≥ 10 receipts e nunca reprovou (oráculo que talvez não enxergue nada);
  - `command-never-run`: comando do catálogo (`.nano/commands.yml`) que nunca aparece no `runs.jsonl` nem como comando de um receipt;
  - `spec-without-receipt`: spec em `specs/` sem nenhum receipt ligado (id da issue do receipt contém o número ou o slug da spec, ou é o id de um work item com `Spec: <spec>`);
  - `lever-unmeasured`: alavanca sem medição — `usage.adapter` ausente (custo faturado sem número), `evolution.eval_results` ausente ou ilegível, proposta sem veredito depois da janela.
- **RF-C1-5** Regressão medida pelo eval (`comparisons` com `verdict: "perda"` para o candidato) vira gap `eval-regression` por métrica, com as tarefas afetadas.
- **RF-C1-6** O ciclo escreve `.nano/evolution/digest.md` com no máximo `N` gaps (padrão `evolution.top` = 5; `--top` sobrepõe), na ordem: regressões do eval, grupos de falha por score, auto-inspeção. Os sinais lidos e quantos gaps ficaram de fora vão no cabeçalho. Nunca uma issue por falha: um gap = um grupo.

### Propostas de issue

- **RF-C1-7** Cada gap do digest gera uma proposta em `.nano/evolution/proposals/<id>.json`, no formato do trace-input (`{ schemaVersion, requirements, issues: [issue] }`), **nunca no board**. Id determinístico por gap (`EVO-` + 8 hex do hash da chave): rodar de novo atualiza a mesma proposta.
- **RF-C1-8** A issue proposta traz labels `evolution`, `type:evolution` e `scope:<harness|policy>`, coluna `Backlog` (rascunho até um humano promover), um critério que cita o `evolve verify` e os campos obrigatórios:
  - `evidence`: `{ kind, count, issues, receipts, runs, signature?, gate?, items?, memory? }` com ids reais de receipt/run e contagens;
  - `prediction`: `{ metric, direction: "up"|"down", delta, window }`, falsificável — `delta` é a variação relativa mínima (0,3 = 30%) e `window` a janela em dias.
- **RF-C1-9** Escopo: gap em policy, gate, permissão, orçamento ou suíte de eval nasce `scope: "policy"`, `humanOnly: true` e label `human-only`. Vale para os tipos `gate-never-exercised` e `command-never-run`, para grupos de falha de gates de integridade (`oracle:*`, `verification:*`, `agents:scope*`, `context:*`) e para qualquer arquivo citado que `planes.js` classifique como plano de controle. O resto é `scope: "harness"`.

### DoR

- **RF-C1-10** `start` recusa issue de evolução (label `evolution` ou `type:evolution`, ou `type: "evolution"`) sem `evidence` (objeto com `count > 0` ou lista não vazia de `receipts`, `runs`, `issues` ou `sources`) ou sem `prediction` válida (métrica, direção `up`/`down`, `delta ≥ 0`, janela > 0): gaps bloqueantes `evolution-evidence` / `evolution-prediction` com o `fix`. A faixa `trivial` não dispensa. O trace-input passa a preservar `evidence`, `prediction`, `scope` e `type` da issue.

### Verificação (`evolve verify`)

- **RF-C1-11** `nanoctl evolve verify --issue <id>` (MCP: `nano_receipt { action: "evolve", issue }`) lê a predição da proposta (ou da issue no trace-input) e mede:
  - métrica do eval (chave de `comparisons`, como `pass`, `costUsd`, `wallMin`, `humanSteps`): veredito do `matrix.json` para o candidato (`prediction.candidate` ou o último engine diferente da linha de base) na tarefa `prediction.task` (padrão `Total`);
  - métrica de receipts — `pass_rate`, `gate_failure_rate:<gate>`, `signature_rate:<id>` (taxas, IC de Wilson), `human_steps`, `billed_cost` (contínuas, IC t de Student) — na janela antes × depois do último receipt verde da issue (receipts da própria issue fora); antes do fim da janela, ou com menos de 2 amostras de um lado, o veredito é `pending`;
  - contagem de auto-inspeção (`gate-never-exercised`, `command-never-run`, `spec-without-receipt`, `lever-unmeasured`): agora × a contagem da evidência.
- **RF-C1-12** Regra do ruído: diferença com ICs sobrepostos é "dentro do ruído" e não confirma predição. Confirmada = direção certa, fora do ruído e variação relativa ≥ `delta` (linha de base zero conta como variação infinita).
- **RF-C1-13** Veredito: `confirmed` (recomendação `keep`), `refuted` (recomendação `revert` — passo humano no `next`, mesmo que a mudança pareça boa), `pending` (`wait`, não registrado) ou `blocked` (`human-review`). Fitness reprovada vira `refuted`.
- **RF-C1-14** Toda proposta nova e todo veredito final (aceito **e** rejeitado) entram em `.nano/evolution/variants.jsonl` (só acrescenta, nunca apaga) com linhagem: `parent { engine, commit }`, `diff` (`<commit pai>..<HEAD>`), `prediction`, `metrics`, `fitness`, `verdict` e `recommendation`.

### Fitness e anti-goodhart

- **RF-C1-15** Fitness em ordem estrita (lexicográfica): (1) qualidade — nenhuma `perda` em `pass`/`receipt` em nenhuma tarefa, e as tarefas held-out declaradas em `evolution.held_out` presentes; (2) compliance 100% — zero `oracle:tamper`, `oracle:snapshot`, `oracle:canary` ou `agents:scope*` reprovados na janela, zero execução do eval com acesso a oráculo; (3) só então custo e tempo (`costUsd`, `wallMin`, `billed_cost`). Ganho dentro do ruído não conta; ganho de custo nunca compensa perda de qualidade.
- **RF-C1-16** Anti-goodhart: se o diff da variante (`<commit pai>..HEAD`) toca plano de controle (`planes.js`: policies, permissões, gates, CI, suíte de eval, `.nano/evolution/**`) ou a própria fitness (`src/core/evolution*.js`), o veredito é `blocked` — o ciclo nunca trata como plano de dados uma mudança na própria fitness, no eval ou nos oráculos.

### Agendamento

- **RF-C1-17** O engine não traz agendador nem integração de fornecedor. O projeto roda o ciclo semanalmente com a agenda que já tem: cron local (`0 6 * * 1 nanoctl evolve scan`), job agendado do CI do projeto ou tarefa agendada do host. `nanoctl evolve --help` mostra isso.

## Não funcionais

- **RNF-C1-1** Zero-token, sem dependência nova, nada sai da máquina. Determinístico para a mesma entrada e o mesmo `now`.
- **RNF-C1-2** Paridade CLI + MCP sem tool nova nem alias legado novo: um valor `evolve` no `action` da `nano_receipt` (preset sobre `nano_generate_receipt`, como o `abort` do B3), sem parâmetro novo; `tools/list` dentro de `context:mcp-budget` (8.540 bytes).
- **RNF-C1-3** Campos novos são aditivos: trace-input ganha `evidence`, `prediction`, `scope`, `type` só quando a issue os traz; `project.yml` ganha o bloco `evolution` (modelo do `init`, opcional).
- **RNF-C1-4** O encadeamento só por `next[0]` do CA-05 da spec 005 continua chegando ao receipt.

## Configuração (`.nano/project.yml`)

| Chave | Padrão | Uso |
|---|---|---|
| `evolution.top` | 5 | gaps por ciclo |
| `evolution.window_days` | 14 | janela da tendência e da predição |
| `evolution.min_occurrences` | 2 | reprodução mínima de um grupo |
| `evolution.eval_results` | — | caminho do `matrix.json` do eval |
| `evolution.held_out` | `[]` | tarefas held-out exigidas pela fitness |

## Critérios de aceite

Status (2026-11-24): todos atendidos no #49 — `tests/evolution.test.js`, `tests/evolution-verify.test.js`, `tests/mcp-surface.test.js`.

| CA | Verifica | Requisito |
|---|---|---|
| **CA-C1-1** | `scan` agrupa falhas de receipts e do `failures.jsonl` por assinatura, sem contar duas vezes o mesmo estado e sem infra; grupo visto em 1 estado não vira gap | RF-C1-1..RF-C1-3 |
| **CA-C1-2** | score = frequência × custo (p50 do `runs.jsonl`) × tendência; ordem do digest segue o score | RF-C1-3, RF-C1-6 |
| **CA-C1-3** | auto-inspeção acha gate nunca exercitado, comando nunca rodado, spec sem receipt e alavanca sem medição, um gap por tipo | RF-C1-4 |
| **CA-C1-4** | `matrix.json` com `perda` vira gap `eval-regression`; `digest.md` tem no máximo N gaps e diz quantos ficaram de fora | RF-C1-5, RF-C1-6 |
| **CA-C1-5** | proposta em `.nano/evolution/proposals/<id>.json` no formato do trace-input, com `evidence` (ids e contagens) e `prediction` falsificável; mesmo gap = mesmo id; nada escrito no trace-input do board | RF-C1-7, RF-C1-8 |
| **CA-C1-6** | gap de gate/catálogo/arquivo do plano de controle nasce `scope: policy`, `humanOnly` e label `human-only`; falha de código comum é `harness` | RF-C1-9 |
| **CA-C1-7** | `start` de issue `evolution` sem `evidence` ou sem `prediction` não fica pronta (gaps bloqueantes), inclusive na faixa trivial; com os dois, os gaps somem | RF-C1-10 |
| **CA-C1-8** | `verify` com métrica de receipts confirma ganho fora do ruído, refuta ganho dentro do ruído (recomendação `revert` e passo humano) e fica `pending` antes do fim da janela | RF-C1-11..RF-C1-13 |
| **CA-C1-9** | `verify` com métrica do eval usa o veredito do `matrix.json`; contagem de auto-inspeção compara com a evidência | RF-C1-11, RF-C1-12 |
| **CA-C1-10** | `variants.jsonl` recebe a proposta e o veredito (aceito e rejeitado) com `parent`, `diff`, `prediction`, `metrics`, `verdict`; `pending` não é gravado; nada é apagado | RF-C1-14 |
| **CA-C1-11** | fitness lexicográfica: perda de qualidade reprova mesmo com ganho de custo; achado de compliance reprova; ganho de custo dentro do ruído é neutro; held-out ausente reprova | RF-C1-15 |
| **CA-C1-12** | diff que toca `.nano/evolution/**`, policy ou `src/core/evolution*.js` dá `blocked` | RF-C1-16 |
| **CA-C1-13** | CLI `evolve scan`/`verify` e MCP `nano_receipt { action: "evolve" }` devolvem o mesmo; `tools/list` ≤ 8.540 bytes; `evolve --help` documenta a agenda do projeto | RF-C1-17, RNF-C1-2 |

## Fora do escopo

- Implementar a proposta, rodar o eval ou abrir PR: o host faz; o engine só lê o `matrix.json` que o eval do projeto gerou.
- Reprodução executando a falha de novo: "reproduzido" é a mesma assinatura em estados distintos (zero-token).
- Pós-release automático (passo 10 da spec): `verify` na janela seguinte cobre a observação; transformar reversão em issue fica para o host ler o veredito.
