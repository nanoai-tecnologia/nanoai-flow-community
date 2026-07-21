# Contrato de API — neutralidade-total-e-observabilidade-declarativa

## Endpoints

Não há endpoint de fornecedor. A superfície é local:

- CLI: `nanoctl observability [--run]`.
- MCP: `nano_observability({ run?: boolean })`.

## Payloads

Entrada opcional: `{ "run": true }` para executar o comando declarado no catálogo.

## Respostas e erros

Relatório: `schemaVersion`, `capability`, `configured`, `applicable`, `status`, `contract`, `findings` e `evidence`.

- `passed`: contrato válido e, quando solicitado, comando passou.
- `failed`: contrato ausente/inválido ou comando falhou.
- `not-applicable`: decisão explícita com justificativa válida.

## Versionamento

Schema `1.0`; mudanças incompatíveis exigem nova versão.
