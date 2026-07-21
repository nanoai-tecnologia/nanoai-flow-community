# Operação e observabilidade do Nano Flow

O Nano Flow não envia telemetria e não depende de plataforma externa. Seu runtime local expõe um health contract testado pelo comando `observability` do catálogo.

## Sinais

- `health`: o endpoint local responde e permanece aberto sem credencial;
- `logs`: o runtime registra endereço e orientações operacionais no processo local.

## Verificação

Execute `nanoctl observability --run` ou a tool MCP `nano_observability` com `run: true`. O kernel resolve `verification.command_ref` em `.nano/commands.yml`; não aceita comando arbitrário no contrato.

## Incidente

Se a verificação falhar, preserve o stdout/stderr no receipt, confirme porta e processo local e corrija o projeto. A escolha de coleta, retenção, alertas e dashboards pertence ao ambiente consumidor.
