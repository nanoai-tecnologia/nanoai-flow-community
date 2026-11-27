# Critérios de aceite — medicao cega

- [x] BENCH.md contém protocolo cego (juiz ≠ autor, anonimização, n mínimo).
  Evidência: src/core/bench.js; tests/measurement.test.js "BENCH.md inclui protocolo cego".
- [x] `override add`/`override stats` funcionam via CLI e MCP; taxa = overrides/receipts.
  Evidência: tests/measurement.test.js "override add grava evento e stats calcula taxa"; tests/mcp.test.js "tool MCP nano_log_override registra e devolve stats".
- [x] Skill sem frontmatter é emitida com frontmatter válido; com frontmatter não é alterada.
  Evidência: tests/measurement.test.js e tests/claude-emit.test.js "skill sem frontmatter recebe metadados e skill rica permanece intacta".
