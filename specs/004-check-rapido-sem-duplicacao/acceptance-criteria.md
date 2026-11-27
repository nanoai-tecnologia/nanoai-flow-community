# Critérios de aceite — check rápido sem duplicação

- [x] CA-REUSE: gate de coverage/audit/e2e não re-executa comando já rodado pelo `check` composto na mesma invocação; opt-out por policy restaura a re-execução.
  Evidência: `reuse_check_results` em `src/core/gates.js`; `tests/check-fast.test.js` ("gate min_coverage reaproveita o coverage do check", "reuse_check_results:false restaura a re-execução").
- [x] CA-TEMPLATE: catálogo gerado tem `check` paralelo sem `test`+`coverage` juntos; catálogos antigos sem `parallel` seguem serial.
  Evidência: `src/core/catalog-template.js`; `tests/check-advisories.test.js` ("catalogYaml: check paralelo sem test+coverage juntos"); serial por padrão em `tests/check-fast.test.js` ("composto serial expõe failed com a etapa que parou").
- [x] CA-FAILURES: composto reporta todas as etapas que falharam.
  Evidência: `tests/check-fast.test.js` ("composto paralelo lista TODAS as falhas", "runGates: commands:check nomeia todas as etapas que falharam").
- [x] CA-ADVISORIES: `doctor`/`assess` avisam suíte duplicada e `check` serial com ≥3 filhos, sem mexer no score.
  Evidência: `src/core/check-advisories.js:37`; `tests/check-advisories.test.js` ("doctor expõe advisories fora do score; assess lista como low").
- [x] CA-STACKS: pack python sugere `pytest -n auto` (xdist) e tem gate `coverage`.
  Evidência: `src/core/stack-defs.js:13`; `tests/check-advisories.test.js` ("catalogYaml: stack python sugere pytest -n auto como comentário e tem gate coverage").

## Comandos de verificação (referência)

- `test` (catálogo): `node tools/test-suite.mjs`
- `check` (catálogo): validação completa do kernel
