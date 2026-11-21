# Definition of Done — engine eficiente

- [ ] Spec 005 Marco 3 (`usage`) concluído antes da Frente 2 (taxa de cache)
- [ ] Motivo do `--test-concurrency=1` confirmado antes de paralelizar testes
- [ ] Lint passou
- [ ] Testes passaram (CA-01..CA-38 cobertos, exceto CA-25, removido)
- [ ] Contratos atualizados (receipt 1.1, `commands.yml` com `heavy`)
- [ ] Medições de antes/depois (tempo do gate de testes, bytes por receipt) registradas no ExecPlan
- [ ] Validado com `node ./bin/nanoctl.js check` em processo novo
- [ ] `npm run language-gate` e `npm run package-gate` verdes
- [ ] Testado em Windows e Linux
- [ ] `nano_run_check` passou
- [ ] `nano_accept` passou quando configurado
- [ ] Receipt gerado
- [ ] PR aberto e vinculado à issue
