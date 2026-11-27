# Definition of Done — harness de ponta (onda A)

- [x] Repositório do eval criado por humano e A0 entregue antes de medir qualquer alavanca
  Evidência: ExecPlan, Progresso (2026-11-24): `nanoai-tecnologia/nanoai-flow-eval` criado com autorização do usuário; Marco A0 entregue antes dos marcos A1–A7.
- [x] Lint passou — gates estáticos do `check` + `language-gate`
  Evidência: CI verde (Node 20 e 22) no PR #64 (release 1.9.3), que roda `nanoctl check` e `npm run language-gate`.
- [x] Testes passaram (CA-01..CA-23)
  Evidência: `acceptance-criteria.md` com CA-01..CA-23 marcados; CA-01 e CA-23 fechados pela matriz k = 5 (#67).
- [x] Contratos atualizados (receipt 1.2, chaves novas de `quality.yml`/`ceremony.yml`/`project.yml`)
  Evidência: `schemas/receipt.schema.json` (`harness`, `autonomy`, `failureClass`); tabela de chaves em `api-contract.md`.
- [x] Medição antes/depois com eval k = 5 registrada no ExecPlan (CA-23)
  Evidência: ExecPlan, Medições (2026-11-27): 1.9.3 contra 1.6.2, 60 de 60 execuções.
- [x] Validado com `node ./bin/nanoctl.js check` em processo novo
  Evidência: passo do CI `node ./bin/nanoctl.js check --skip-project-commands` verde no PR #64.
- [x] `npm run language-gate` e `npm run package-gate` verdes
  Evidência: passos do CI verdes no PR #64.
- [x] Testado em Windows e Linux (CI)
  Evidência: Linux no CI (runner self-hosted); Windows no desenvolvimento e no eval k = 5, rodados em Windows 11.
- [x] `nano_check` passou
  Evidência: o mesmo gate do item "Validado com `node ./bin/nanoctl.js check`".
- [ ] `nano_accept` passou quando configurado
  Pendente: não há accept registrado da issue de fechamento da onda A.
- [ ] Receipt gerado
  Pendente: não há receipt versionado da onda A (os receipts do dogfood ficam fora do git).
- [x] PR aberto e vinculado à issue
  Evidência: um PR por marco, listados no Progresso do ExecPlan (#36 a #69); issues da onda A no work item `WI-1795000000000-spec-007-onda-a`.
