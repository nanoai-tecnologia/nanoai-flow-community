# Definition of Done — harness de ponta (onda A)

- [ ] Repositório do eval criado por humano e A0 entregue antes de medir qualquer alavanca
- [ ] Lint passou — gates estáticos do `check` + `language-gate`
- [ ] Testes passaram (CA-01..CA-23)
- [ ] Contratos atualizados (receipt 1.2, chaves novas de `quality.yml`/`ceremony.yml`/`project.yml`)
- [ ] Medição antes/depois com eval k = 5 registrada no ExecPlan (CA-23)
- [ ] Validado com `node ./bin/nanoctl.js check` em processo novo
- [ ] `npm run language-gate` e `npm run package-gate` verdes
- [ ] Testado em Windows e Linux (CI)
- [ ] `nano_check` passou
- [ ] `nano_accept` passou quando configurado
- [ ] Receipt gerado
- [ ] PR aberto e vinculado à issue
