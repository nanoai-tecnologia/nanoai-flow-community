# Contrato de API — check rápido sem duplicação

Sem endpoint HTTP. Contrato é o formato de catálogo/policy e o retorno das funções do kernel.

## Catálogo (`.nano/commands.yml`)

- `parallel: true` em comando composto: filhos diretos concorrentes (já existia; agora default no template).

## Policy (`.nano/policies/quality.yml`)

- `reuse_check_results: {enabled: true|false}` — default `true`.

## Retornos

- `runComposed` → `{ name, ok, results, failed: string[] }`.
- `runCommand(root, name, { memo })` → resultado com `reused: true` quando veio do memo.
- Gate `quality:coverage` / `security:dependencies` / `quality:e2e-smoke` → `reused: true` quando reaproveitado.
- `doctorScore` → `advisories: [{ id, message, fix }]` (fora de `score`/`missing`).

## Versionamento

Aditivo; `schemaVersion` do check permanece `1.0`.
