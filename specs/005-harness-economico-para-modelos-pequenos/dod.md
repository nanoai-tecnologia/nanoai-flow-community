# Definition of Done — harness econômico para modelos pequenos

- [x] ADR 0010 do umbrella aprovada (receipt 1.1 + adapters de uso + faixas de cerimônia) — mergeada no umbrella (PR #18, 2026-11-21)
- [x] Repo de destino decidido e registrado no ExecPlan (`nanoai-flow-community`, ADR 0008 §7 do umbrella)
- [x] `CAPABILITY_OFFERING` reflete a oferta Community de `usage`, `receipt stats`, `next` e faixas (pendência 3 da ADR 0008) — são partes de `receipt`, `start` e `check`, todas `COMMUNITY`; o teste de paridade exige classificação explícita de capability nova
- [x] Lint passou — o catálogo da Community não tem comando `lint`; os gates estáticos do `check` (tamanho de arquivo/função, debug, segredo, injeção) e o `language-gate` cumprem esse papel e estão verdes
- [x] Testes passaram (CA-01..CA-33 cobertos)
- [x] Contratos atualizados (`schemas/receipt.schema.json` 1.1)
- [x] Baseline e resultado de bytes/resposta registrados no ExecPlan
- [x] Validado com `node ./bin/nanoctl.js check` em processo novo (o MCP global não reflete o código local)
- [x] `npm run language-gate` e `npm run package-gate` verdes
- [x] `nano_run_check` passou
- [x] `nano_accept` passou quando configurado — dogfood `FECH-1` (2026-11-21): `start` → `check` completo → `accept` → `receipt` na branch `chore/fechamento-005-006`; na primeira passada o `accept` reprovou `tier-underdeclared` (declarado `standard`, diff de 55 arquivos e path sensível exigiam `complex`) e `started-without-assignee`; corrigida a issue, passou
- [x] Receipt gerado (dogfood) — receipt `passed` com 26 checks, comandos do projeto executados, faixa `complex`, `next: []`. `usage` ficou `null` com `usageReason`: ler o transcript da sessão do host para o adapter `transcript-jsonl` exige autorização de quem é dono da conversa, e ela não foi dada nesta rodada (o caminho sem adapter é o CA-09)
- [x] PR aberto e vinculado à issue
