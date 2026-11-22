# Definition of Done — engine eficiente

- [x] Spec 005 Marco 3 (`usage`) concluído antes da Frente 2 (taxa de cache) — as duas estão na `main`; a taxa de cache vive em `receipt-stats.js` da 005, coberta por teste (CA-11)
- [x] Motivo do `--test-concurrency=1` confirmado antes de paralelizar testes — ver Marco 3 no ExecPlan
- [x] Lint passou — gates estáticos do `check` + `language-gate`; o catálogo não tem `lint`
- [x] Testes passaram (CA-01..CA-38 cobertos, exceto CA-25, removido) — 680 testes, 679 ok, 1 skip; CA-15 atendido na mediana em 2026-11-22 (63–64%; ver ExecPlan)
- [x] Contratos atualizados (receipt 1.1, `commands.yml` com `heavy`) — `affected`, `decisions` e `failures` no schema; `heavy`, `weight` e `affected_command` no api-contract
- [x] Medições de antes/depois (tempo do gate de testes, bytes por receipt) registradas no ExecPlan — seção "Fechamento"
- [x] Validado com `node ./bin/nanoctl.js check` em processo novo — check completo no dogfood `FECH-1`
- [x] `npm run language-gate` e `npm run package-gate` verdes
- [x] Testado em Windows e Linux — Windows local; Linux nos runners self-hosted (CI)
- [x] `nano_run_check` passou — dogfood `FECH-1`
- [x] `nano_accept` passou quando configurado — dogfood `FECH-1`, depois de corrigir faixa e responsável
- [x] Receipt gerado — dogfood `FECH-1`: `passed`, 26 checks, comandos do projeto executados
- [x] PR aberto e vinculado à issue — PRs #17, #18, #20, #22 e o PR de fechamento; issues substituídas pelos marcos e pela `FECH-1`
