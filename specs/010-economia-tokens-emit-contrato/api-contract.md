# Contrato de API — economia-tokens-emit-contrato

> A "API" aqui = a interface das tools MCP `nano_*` e o formato dos seus payloads de saída. Mudança é de **forma de saída**, não de assinatura (evita quebrar consumidores).

## Endpoints (tools afetadas)

- `nano_start` — saída do protocolo DoR/board: prosa → passos estruturados.
- `nano_accept` — saída do protocolo DoD: prosa → passos estruturados.
- `nano_inspect` — mantém schema; reordena campos (prefixo estável, volátil ao fim); `concise` default.
- `nano_receipt` — anexa bloco de medição de tokens (antes/depois).
- `nano_inspect graph` — trunca saída grande + campo de recarga.

## Payloads

- **Protocolo estruturado:** `{ steps: [{ order, action, tool, done_when }], blockers: [...] }`.
- **Inspect reordenado:** campos estáveis primeiro (`counts`, `stacks`, `specs`, `commands`), voláteis ao fim (`commit`, `trend`, timestamp).
- **Truncamento:** `{ items: [...], truncated: N, reload: "<chamada exata>" }`.

## Respostas e erros

- Assinaturas de entrada inalteradas → retrocompatível.
- Erro de gate (DoR/DoD não satisfeito) continua explícito e acionável, agora em forma estruturada.

## Versionamento

- Mudança de forma de saída entra como minor do engine (alvo 1.9.4), atrás de medição no eval.
- Propagação do `rules.md` por `nanoctl emit`; arquivos emitidos nunca editados à mão.
