# Definition of Done — prova e grader fora do agente (fase 1)

- [ ] Fase 1 (F1-ORC + F1-RCP) marcada para a 1.9.4; fases F2–F7 fora da 1.9.4
- [ ] Lint passou — gates estáticos do `check` + `language-gate`
- [ ] Testes passaram (CA-01..CA-08)
- [ ] Contratos atualizados (receipt 1.4, chaves novas de `budget`/`quality.yml`)
- [ ] Medição antes/depois com eval k ≥ 5 registrada no ExecPlan (CA-08)
- [ ] Validado com `node ./bin/nanoctl.js check` em processo novo
- [ ] `npm run language-gate` e `npm run package-gate` verdes
- [ ] Testado em Windows e Linux (CI)
- [ ] `nano_check` passou
- [ ] `nano_accept` passou quando configurado
- [ ] Receipt gerado
- [ ] PR aberto e vinculado à issue

> Esta entrega (spec 008) é só documentação: o DoD acima vale para a implementação da fase 1, feita pela sessão da onda de custo. O PR de docs fecha quando a spec está revisada e o CI de docs está verde.
