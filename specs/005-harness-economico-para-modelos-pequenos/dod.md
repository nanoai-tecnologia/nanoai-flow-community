# Definition of Done — harness econômico para modelos pequenos

- [ ] ADR 0010 do umbrella aprovada (receipt 1.1 + adapters de uso + faixas de cerimônia)
- [x] Repo de destino decidido e registrado no ExecPlan (`nanoai-flow-community`, ADR 0008 §7 do umbrella)
- [ ] `CAPABILITY_OFFERING` reflete a oferta Community de `usage`, `receipt stats`, `next` e faixas (pendência 3 da ADR 0008)
- [ ] Lint passou
- [x] Testes passaram (CA-01..CA-33 cobertos)
- [x] Contratos atualizados (`schemas/receipt.schema.json` 1.1)
- [x] Baseline e resultado de bytes/resposta registrados no ExecPlan
- [x] Validado com `node ./bin/nanoctl.js check` em processo novo (o MCP global não reflete o código local)
- [x] `npm run language-gate` e `npm run package-gate` verdes
- [x] `nano_run_check` passou
- [ ] `nano_accept` passou quando configurado
- [ ] Receipt gerado (dogfood: o próprio receipt com `usage`)
- [x] PR aberto e vinculado à issue
