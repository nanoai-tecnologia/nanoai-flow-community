# Contrato de API — gate de PQC-readiness

Sem endpoint HTTP. Contrato é a view de inspeção, o formato de policy, o gate e os campos aditivos do receipt.

## Inspeção (`nano_inspect` / `nanoctl inspect pqc`)

- View `pqc`, `--json` opcional.
- Retorno:
  ```
  {
    pqcInventoryVersion: "1.0",
    inventory: [{ file, line, primitive, role, status, source, confidence }],
    counts: { byRole: {...}, byStatus: {...} }
  }
  ```
- `role` ∈ `{key-exchange, signature, key-encapsulation, hash, symmetric, unknown}`
- `status` ∈ `{quantum-vulnerable, pqc, hybrid, deprecated, ok}`
- `source` ∈ `{code, dependency}`; `confidence` ∈ `{high, low}`

## Stack (`stack-defs` / `.nano/stacks.json`)

- `cryptoDetectors: [{ pattern, primitive, role, status }]` — `pattern` é literal/regex de algoritmo ou import; aplicado por linguagem do pack.

## Policy (`.nano/policies/pqc.yml`)

- `mode: advisory | enforce` — default `advisory`.
- `forbid_new: [primitive | role]` — proibidos em código novo/alterado.
- `require_agility: { enabled: bool, wrapper_hint: string }`.
- `targets: { key-exchange: <YYYY-MM-DD>, signature: <YYYY-MM-DD> }`.
- `allow: [{ file, primitive, reason }]` — exceção com rastro.
- Ausência do arquivo = policy vazia (gate roda advisory, inventário só informa).

## Gate (`nano_check` → `pqc:readiness`)

- Retorno: `{ ok, mode, violations: [{ rule, file, line, primitive, fix }], advisories: [{ id, message, fix }] }`.
- `advisory`: `ok` sempre `true`; tudo em `advisories`.
- `enforce`: `ok=false` quando `violations` não vazio; mensagem nomeia cada violação e o passo humano.

## Receipt (aditivo sobre 1.3)

- `predicate.pqc: { digest, counts: { quantumVulnerable, pqc, hybrid }, mode }`.
- Linha guarda só `intoto.pqc: <digest>` (reconstruível); `schemaVersion` do receipt continua `1.3`.

## Diagnóstico (`doctor` / `assess`)

- `advisories` ganha `pqc-vulnerable-kex`, `pqc-hardcoded` (fora de `score`/`missing`); `assess` como `low`/`medium`.

## Versionamento

Tudo aditivo. `pqcInventoryVersion: "1.0"`; receipt `schemaVersion` inalterado; nenhum campo existente muda de forma.

## Referências

- ADR 0012 (umbrella, `docs/adr/0012-cripto-agilidade-do-receipt-sign.md`): cripto-agilidade do `receipt.sign`, enum `ssh|rsa|ml-dsa|hybrid`.
- Spec 007 / C3 (receipt in-toto 1.3): base do `predicate` e da cadeia.
- Spec 004: mecanismo de `advisories` em `doctor`/`assess`.
- ADR 0004: fronteira Community/Professional (guardrail é Community).
