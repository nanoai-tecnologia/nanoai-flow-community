# Spec: neutralidade-total-e-observabilidade-declarativa

## Objetivo

Consolidar o produto sob a identidade **Nano Flow** e tornar a neutralidade uma propriedade verificável: nenhum fornecedor, empresa, host, SCM, CI ou ferramenta de observabilidade pode ser requisito para inicializar, operar, validar ou auditar um projeto.

## Escopo

- Nome padrão do repositório, pacote, documentação e servidor MCP como `nano-flow`, preservando `nanoctl` como alias compatível.
- Defaults canônicos `local` para SCM/CI e `agents` para contexto de agentes.
- Contrato `.nano/neutrality.yml` com gate configurável contra vínculos organizacionais proibidos.
- Contrato `.nano/observability.yml` que exige do projeto uma decisão explícita e, quando aplicável, sinais, runbook e comando de verificação do catálogo.
- Capability CLI/MCP de observabilidade sem SDK, endpoint, agente ou fornecedor embutido.
- Doctor, check, assess, manifest, receipts, templates e documentação atualizados.
- Política formal que permite adapters opcionais, mas proíbe dependência ou default de fornecedor no núcleo canônico.
- Atualização do repositório remoto para `nano-flow` depois da validação local.

## Não-escopo

- Escolher ou instalar ferramenta de logs, métricas, traces, alertas ou incidentes.
- Fazer merge/deploy, configurar infraestrutura externa ou criar credenciais.
- Remover compatibilidade explícita com hosts/providers quando ela for solicitada pelo projeto.
- Declarar que worktree isola portas, bancos, containers ou serviços.

## Contexto

A documentação histórica misturava princípios genéricos com namespace, registry e policies de uma empresa. O kernel atual já removeu essa dependência, mas ainda possui identidade antiga, instalação ligada a um repositório pessoal, fallback de host específico, recomendação de CI específica e nenhuma prova automatizada de neutralidade. Observabilidade também aparece apenas como preocupação indireta: o kernel deve verificar que o projeto assumiu essa responsabilidade sem implementar a solução.
