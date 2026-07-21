# Nano Flow

## Entrega

Esta versão consolida a identidade Nano Flow e torna a neutralidade verificável.

## Validado nesta geração

- suíte completa do catálogo: passou.
- `node ./bin/nanoctl.js check --skip-project-commands`: passou.
- `node ./bin/nanoctl.js check`: passou.
- Runtime HTTP `/health`: passou.
- MCP stdio `initialize` e `tools/list`: passou.

## Uso recomendado

1. Instale localmente com `npm install -g .`.
2. Em qualquer projeto, rode `nanoctl init --yes`.
3. Aponte o agent host escolhido para `nanoctl mcp`.
4. Emita adapter específico somente quando necessário: `nanoctl emit --ide <adapter>`.
5. Configure e prove observabilidade com `nanoctl observability --run`.

## Observação honesta

Adapters específicos são compatibilidade opt-in. Sem seleção ou credencial, SCM, CI e change requests permanecem locais e o fluxo operacional continua funcional.
