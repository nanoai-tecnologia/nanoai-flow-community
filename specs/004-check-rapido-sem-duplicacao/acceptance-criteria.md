# Critérios de aceite — check rápido sem duplicação

- [ ] CA-REUSE: gate de coverage/audit/e2e não re-executa comando já rodado pelo `check` composto na mesma invocação; opt-out por policy restaura a re-execução.
- [ ] CA-TEMPLATE: catálogo gerado tem `check` paralelo sem `test`+`coverage` juntos; catálogos antigos sem `parallel` seguem serial.
- [ ] CA-FAILURES: composto reporta todas as etapas que falharam.
- [ ] CA-ADVISORIES: `doctor`/`assess` avisam suíte duplicada e `check` serial com ≥3 filhos, sem mexer no score.
- [ ] CA-STACKS: pack python sugere `pytest -n auto` (xdist) e tem gate `coverage`.

## Comandos de verificação (referência)

- `test` (catálogo): `node tools/test-suite.mjs`
- `check` (catálogo): validação completa do kernel
