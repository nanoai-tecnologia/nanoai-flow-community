# Requisitos — neutralidade-total-e-observabilidade-declarativa

## Funcionais

- **REQ-NEUTRAL-1:** `nano-flow` é a identidade padrão do pacote/repositório/produto; `nanoctl` permanece compatível.
- **REQ-NEUTRAL-2:** init e auto-detecção usam somente defaults genéricos (`local` e `agents`).
- **REQ-NEUTRAL-3:** o check executa um gate de neutralidade definido pelo próprio projeto.
- **REQ-OBS-1:** todo projeto inicializado recebe `.nano/observability.yml`.
- **REQ-OBS-2:** projeto com observabilidade aplicável declara owner, ao menos um sinal, runbook existente e `command_ref` presente no catálogo.
- **REQ-OBS-3:** CLI e MCP retornam relatório determinístico e só executam o comando declarado quando `run=true`.
- **REQ-DOC-1:** documentação canônica explica identidade, fronteira de adapters, observabilidade e umbrella sem vínculo empresarial.

## Não funcionais

- Zero chamadas de LLM e zero token próprio.
- Zero rede por padrão.
- Nenhum SDK ou serviço de observabilidade como dependência.
- Configuração idempotente, portable e legível por máquina.
- Compatibilidade preservada para o binário `nanoctl` e prefixo MCP `nano_*`.

## Regras de negócio

- Compatibilidade com fornecedor é permitida apenas como adapter opcional e seleção explícita.
- Ausência de decisão sobre observabilidade é lacuna; `required: false` exige justificativa não vazia.
- `required: true` sem evidência verificável reprova o gate.
- O kernel prova contrato e execução; o projeto escolhe implementação e destino dos sinais.
- Merge/deploy e renomeações externas irreversíveis continuam fora dos gates automáticos.
