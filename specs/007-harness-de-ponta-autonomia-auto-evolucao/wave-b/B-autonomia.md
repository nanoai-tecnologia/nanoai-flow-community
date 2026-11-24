# Onda B — autonomia (B7 e B8)

Requisitos e critérios de aceite dos marcos B7 e B8 da spec 007. Consolidação nos arquivos da spec é humana.

## Evidência

| Item | Evidência | O que vira requisito |
|---|---|---|
| B7 | Plano de dados × plano de controle ([2607.23438](https://arxiv.org/abs/2607.23438)) | O agente age sozinho no plano de dados; o plano de controle é humano por construção, não por configuração. |
| B7 | 67% de correções certas com abstenção ([FlowAgent, 2610.07289](https://arxiv.org/abs/2610.07289)) | Reparo de CI só nas classes elegíveis; fora delas, ou sem confiança, o engine se abstém e entrega a evidência ao humano. |
| B8 | −32% de custo com término antecipado guiado por experiência ([EET, 2601.05777](https://arxiv.org/abs/2601.05777)) | Assinatura de falha que já derrubou outra issue manda parar e escalar antes de `escalate_after`. |
| B8 | −65,9% de custo passando do modelo forte ao fraco no ponto certo ([AgentBaton, 2610.35959](https://arxiv.org/abs/2610.35959)) | Cada passo do `next` diz se pede modelo `capable` ou `efficient`; o host decide qual usar. |

## B7 — nível de autonomia por plano + reparo de CI com abstenção

### Requisitos

- **RF-B7-1** Toda ação que o `next` pode pedir pertence a uma classe e a um plano, definidos no código:
  - plano de dados: `patch_code`, `rerun_checks`, `update_board`, `open_pr`, `record_evidence`;
  - plano de controle: `ci_config`, `policies`, `permissions`, `gates`, `budgets`, `eval_suite`, `merge_production`, `deploy_production`, `secrets`, `data_migrations`, `publish`.
- **RF-B7-2** `.nano/permissions.yml` ganha `action_autonomy` (agrupada por plano ou solta), com `auto` ou `human` por classe. Sem a chave, o default do código vale: plano de dados `auto`, plano de controle `human`. No plano de dados, valor presente e diferente de `auto` vale `human` (conservador).
- **RF-B7-3** Plano de controle é sempre `human`: `auto` numa classe de controle é ignorado em código, em qualquer lugar do arquivo (mesmo listado sob `data`), e o passo que o pede diz que o `auto` foi ignorado.
- **RF-B7-4** O `next` aplica o nível depois das flags `autonomy.can_*` existentes: passo de plano de dados `auto` segue; classe `human` (de dados configurada assim, ou de controle) vira `tool: null` com o motivo (classe, plano e de onde vem a decisão).
- **RF-B7-5** O modelo de arquivo do `init` (`permissionsTemplate`) traz `action_autonomy` comentado; o `sync` só propõe, nunca aplica. Este repositório não edita o próprio `.nano/permissions.yml`.
- **RF-B7-6** Classificador de reparo (`src/core/ci-repair.js`) lê a falha de um gate de comando (saída dos filhos que falharam) e devolve: tipo (`test`, `lint`, `type`), teste ou regra que falhou, locais `arquivo:linha` no repositório e a classe:
  - **elegível**: falha de teste, lint ou tipo localizada em arquivo do diff da issue (ou em teste que alcança o diff pelo grafo de imports);
  - **inelegível**: infraestrutura (`failure-class.js`), ambiente/dependência (módulo de pacote ausente, comando inexistente, falha de resolução de pacote), instável (mesma árvore, veredito diferente), falha fora do diff, falha em arquivo do plano de controle;
  - **baixa confiança**: nenhum local no repositório ou mais de 5 testes distintos falhando.
- **RF-B7-7** Falha elegível: `next[0]` é `nano_run_check` (classe `patch_code`) com o teste que falhou e o `arquivo:linha` no `why`/`fix`, mesmo fora de rodada de CI.
- **RF-B7-8** Em rodada de CI (`ciRound`), falha inelegível ou de baixa confiança: o engine se abstém — `next[0]` é `tool: null` com o motivo e a evidência no `fix`. Fora de rodada de CI, o comportamento anterior continua (repetir o check, ou repetir por infra — RF-A7-1).
- **RF-B7-9** Falha localizada num arquivo do plano de controle vira `tool: null` com a classe (`plano de controle (ci_config)` etc.), dentro ou fora de rodada de CI.
- **RF-B7-10** O cap `ci_rounds` continua valendo antes de tudo: estourado, humano, sem sugestão de reparo.

### Critérios de aceite

- [ ] **CA-B7-1** Sem `action_autonomy`, os níveis são os defaults (dados `auto`, controle `human`) e o fluxo do fixture segue igual (CA-05 da spec 005 verde).
- [ ] **CA-B7-2** `action_autonomy` com `auto` em classe de controle (sob `control`, sob `data` ou solta) continua `human`; o passo diz que o `auto` foi ignorado.
- [ ] **CA-B7-3** `patch_code: human` faz o passo "corrija e repita o check" virar `tool: null` com o motivo; `rerun_checks: human` faz o mesmo com o check de rotina.
- [ ] **CA-B7-4** Falha de teste localizada em arquivo do diff gera `next[0]` `nano_run_check` com o nome do teste e o `arquivo:linha`.
- [ ] **CA-B7-5** Em rodada de CI, cada classe inelegível (infra, ambiente/dependência, instável, fora do diff, plano de controle) e a baixa confiança geram `tool: null` com o motivo e a evidência.
- [ ] **CA-B7-6** Fora de rodada de CI, falha inelegível que não é de plano de controle mantém o `next` anterior (`nano_run_check`); falha em arquivo de plano de controle é humana.
- [ ] **CA-B7-7** Rodada de CI acima de `ci_rounds` é humana mesmo com falha elegível.
- [ ] **CA-B7-8** O parser reconhece TAP/`node:test`, jest/vitest, pytest, go test, eslint (stylish) e tsc; caminhos absolutos dentro da raiz viram relativos e `node_modules`/`node:internal` ficam de fora.
- [ ] **CA-B7-9** O fluxo real (`checkFlow` com git) leva da falha elegível ao passo de reparo e, com `ciRound`, da falha fora do diff à abstenção.

## B8 — escalonamento por histórico + dica de modelo por fase

### Requisitos

- **RF-B8-1** Cada check com issue grava, para cada gate que falhou por código, uma linha em `.nano/state/failures.jsonl` (local, fora do git, limitado às últimas 1.000 linhas): issue, gate, assinatura normalizada, contagem da sequência do gate e `stateId`. Falha de infraestrutura nunca entra.
- **RF-B8-2** Assinatura = gate + primeira linha de erro da saída (ou o teste que falhou), com números, `linha:coluna` e prefixo absoluto da raiz removidos; gate sem saída usa a mensagem ou o primeiro `fix`. Saída sem linha de erro reconhecível não gera assinatura (nunca casa).
- **RF-B8-3** Se a assinatura atual já apareceu em outra issue que terminou sem aceite (receipt sem nenhum `passed`, ou evento `abort` no log da issue) ou que nela chegou a `escalate_after` falhas seguidas, `next[0]` é "pare e escale" (`tool: null`) já na primeira falha, citando até 3 ids de issue anteriores.
- **RF-B8-4** Cada passo do `next` traz `model_hint`: `capable` ou `efficient`, neutro de fornecedor. Fases `capable`: `spec`, `plan`, `diagnosis`, `ambiguity`, `repeated_failure`. Fases `efficient`: `implement`, `rerun`, `board`, `receipt`.
- **RF-B8-5** O mapeamento fase → dica vive em `model_hints` da política de cerimônia (defaults no código, chave no modelo de `ceremony.yml`). Valor fora de `capable`/`efficient` volta ao default: a dica nunca nomeia modelo nem fornecedor.
- **RF-B8-6** A dica é texto consultivo: não muda o passo, a ferramenta nem os argumentos. O formato do passo continua `{ tool, args, cli, why, fix? }` com campos opcionais novos.

### Critérios de aceite

- [ ] **CA-B8-1** Assinatura igual entre execuções com números/linhas diferentes; infra não gera assinatura; saída sem erro reconhecível não gera assinatura.
- [ ] **CA-B8-2** Assinatura vista numa issue terminada sem aceite (ou que estourou `escalate_after`) gera "pare e escale" na primeira falha da issue atual, com o id anterior; issue anterior aceita, em andamento sem estouro ou a própria issue atual não disparam.
- [ ] **CA-B8-3** No fluxo real, a issue B que repete a falha de uma issue A abortada recebe "pare e escale" antes de `escalate_after`; falha de infra repetida não dispara.
- [ ] **CA-B8-4** Todo passo de `next` (start, check, accept, receipt, doctor, humano) tem `model_hint` em `capable|efficient`; spec/plano/diagnóstico/ambiguidade/falha repetida → `capable`; reparo localizado, check de rotina, quadro e receipt → `efficient`.
- [ ] **CA-B8-5** `model_hints` em `ceremony.yml` muda a dica de uma fase; valor com nome de modelo é ignorado e nenhum `next` contém nome de fornecedor ou de modelo.
- [ ] **CA-B8-6** Orçamento de `tools/list` (`context:mcp-budget`) inalterado: nenhum parâmetro novo de tool.

## Fora do escopo

- Ler logs do provedor de CI: o reparo classifica a falha que o `check` local reproduz (o host passa `ciRound`).
- Abrir PR sozinho: `open_pr` é classe de dados para o host; nenhum passo do engine abre PR.
- `runs.jsonl` não tem issue nem saída; a assinatura usa o próprio check e os receipts.
