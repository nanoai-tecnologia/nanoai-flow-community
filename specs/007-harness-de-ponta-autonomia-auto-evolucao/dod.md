# Definition of Done — harness de ponta (onda A)

- [x] Repositório do eval criado por humano e A0 entregue antes de medir qualquer alavanca
  Evidência: ExecPlan, Progresso (2026-11-24): `nanoai-tecnologia/nanoai-flow-eval` criado com autorização do usuário; Marco A0 entregue antes dos marcos A1–A7.
- [ ] Lint passou — gates estáticos do `check` + `language-gate`
  Pendente: falta uma execução verde registrada na árvore atual.
- [ ] Testes passaram (CA-01..CA-23)
  Pendente: as marcas dos critérios não provam a execução; falta uma execução verde da suíte na árvore atual.
- [x] Contratos atualizados (receipt 1.2, chaves novas de `quality.yml`/`ceremony.yml`/`project.yml`)
  Evidência: `schemas/receipt.schema.json` (`harness`, `autonomy`, `failureClass`); tabela de chaves em `api-contract.md`.
- [x] Medição antes/depois com eval k = 5 registrada no ExecPlan (CA-23)
  Evidência: ExecPlan, Medições (2026-11-27): 1.9.3 contra 1.6.2, 60 de 60 execuções.
- [ ] Validado com `node ./bin/nanoctl.js check` em processo novo
  Pendente: falta uma execução verde registrada na árvore atual.
- [ ] `npm run language-gate` e `npm run package-gate` verdes
  Pendente: falta uma execução verde registrada na árvore atual.
- [ ] Testado em Windows e Linux (CI)
  Pendente: o CI roda só em Linux (runner self-hosted); Windows não roda no CI.
- [ ] `nano_check` passou
  Pendente: sem accept nem receipt registrados da issue de fechamento.
- [ ] `nano_accept` passou quando configurado
  Pendente: não há accept registrado da issue de fechamento da onda A.
- [ ] Receipt gerado
  Pendente: não há receipt versionado da onda A (os receipts do dogfood ficam fora do git).
- [x] PR aberto e vinculado à issue
  Evidência: um PR por marco, listados no Progresso do ExecPlan (#36 a #69); issues da onda A no work item `WI-1795000000000-spec-007-onda-a`.
