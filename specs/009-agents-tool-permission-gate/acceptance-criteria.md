# Critérios de aceite — agents-tool-permission-gate

- [ ] CA-1: regra OFF (default) → gate `agents:tool-permission` `passed` (no-op), sem ler agentes.
- [ ] CA-2: regra ON, agente sem `allowed_tools` → `failed` com finding apontando o arquivo.
- [ ] CA-3: regra ON, agente com `allowed_tools` não vazio e sem overlap → `passed`.
- [ ] CA-4: regra ON, tool em `allowed_tools` e `forbidden_tools` ao mesmo tempo → `failed`.
- [ ] CA-5: regra ON, sem diretório `.nano/agents` → `passed`.
- [ ] CA-6: `assess` marca `agents:tool-permission` com severidade `high`.
- [ ] CA-7: gate enfileirado no pipeline de `check` (aparece no resultado de runGates).
