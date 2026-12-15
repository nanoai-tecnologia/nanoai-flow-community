# Critérios de aceite — gate de PQC-readiness

- [ ] CA-INVENTORY: `nanoctl inspect pqc --json` num projeto com RSA (signature), ECDH (key-exchange) e X25519 lista cada um com `role` e `status: quantum-vulnerable`; um uso de ML-KEM aparece com `status: pqc`.
  Evidência: detectores em `src/core/stack-defs.js`; `tests/pqc-inventory.test.js`.
- [ ] CA-HUMAN: a saída humana agrupa por `status` e resume `counts` por `role`; sem `--json` é legível e sem ruído em projeto sem cripto (inventário vazio, mensagem clara).
  Evidência: `tests/pqc-inventory.test.js` ("saída humana agrupa por status", "projeto sem cripto: inventário vazio").
- [ ] CA-POLICY-ADVISORY: sem `pqc.yml`, o gate `pqc:readiness` roda em `advisory` e nunca reprova o `check`; violações viram advisories.
  Evidência: `src/core/gates.js`; `tests/pqc-gate.test.js` ("advisory por padrão não reprova").
- [ ] CA-POLICY-ENFORCE: com `mode: enforce` e `forbid_new: [ecdsa]`, um diff que introduz ECDSA reprova o gate nomeando arquivo/linha; ECDSA já existente no legado não reprova (vira advisory).
  Evidência: `tests/pqc-gate.test.js` ("enforce reprova primitivo novo", "legado não reprova").
- [ ] CA-AGILITY: com `require_agility`, algoritmo hard-coded em código novo reprova em enforce e vira advisory `pqc-hardcoded` em advisory; cripto vinda do wrapper configurável passa.
  Evidência: `tests/pqc-gate.test.js` ("require_agility: literal reprova, wrapper passa").
- [ ] CA-RECEIPT: receipt gerado traz `predicate.pqc.digest` igual ao `sha256` do snapshot do inventário e `counts`; a linha guarda só `intoto.pqc` e continua ≤20% da pasta.
  Evidência: `tests/pqc-receipt.test.js`; CA-C3-11 (spec 007) continua verde.
- [ ] CA-DOCTOR: `doctor`/`assess` listam `pqc-vulnerable-kex` e `pqc-hardcoded` como advisories fora do score; `targets` vencido eleva a `medium`.
  Evidência: `src/core/check-advisories.js`; `tests/pqc-gate.test.js` ("doctor expõe advisories de PQC fora do score").
- [ ] CA-EXCEPTION: `allow: [{file, primitive, reason}]` silencia aquela violação com o `reason` no resultado; não existe flag global que desligue o gate sem rastro.
  Evidência: `tests/pqc-gate.test.js` ("exceção com reason silencia só a entrada").
- [ ] CA-COMPAT: projeto sem `pqc.yml` e sem `cryptoDetectors` tem `check`, `doctor` e `receipt` idênticos ao estado anterior (campos aditivos ausentes); `tools/list` dentro do `context:mcp-budget`.
  Evidência: suíte existente verde; `tests/pqc-gate.test.js` ("compat: sem config, comportamento inalterado").
- [ ] CA-NO-DEP: nenhuma dependência nova no `package.json` do engine; detecção offline, sem rede, sem execução do código do adotante.
  Evidência: diff de `package.json` vazio; `tests/pqc-inventory.test.js` ("detecção offline não lê rede").

## Comandos de verificação (referência)

- `inspect pqc` (CLI): `node ./bin/nanoctl.js inspect pqc --json`
- `check` (catálogo): validação completa do engine
- `receipt verify`: `node ./bin/nanoctl.js receipt verify`
