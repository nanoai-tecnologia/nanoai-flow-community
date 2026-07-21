# Spec: medicao cega

## Objetivo

Tornar a medição do kernel defensável (protocolo cego) e contínua (backtest de
overrides), e melhorar o auto-trigger das skills emitidas (frontmatter rico).

Fontes: white paper Management Solutions 2024 (revisão caso a caso double-blind,
overrides backtest, record-keeping) + revisão de literatura do kernel
(maior lacuna: validação externa com protocolo cego, não features novas).

## Escopo

1. **Protocolo cego no BENCH.md** — seção com regras: juiz ≠ autor, respostas
   anonimizadas (rotular X/Y, ordem aleatória), n mínimo por task, registro da
   campanha em `docs/bench-campanhas.md`.
2. **Backtest de overrides** — `nanoctl override add <nota>` grava evento em
   `.nano/history.jsonl`; `nanoctl override stats` devolve contagem de overrides,
   receipts e taxa. Tool MCP `nano_log_override`.
3. **SKILL.md rico no emit** — skills de `.nano/model/skills/` sem frontmatter
   ganham frontmatter (`name`, `description`) na emissão para
   `.claude/skills/<nome>/SKILL.md`; com frontmatter passam intactas.

## Não-escopo

Métricas de produto LLM (ROUGE, toxicidade, XAI), flywheel/auto-memory,
subagent personas, hooks nativos de IDE — categoria errada ou backlog
(ver análise de 2026-07-10).

## Contexto

O bench atual tem juiz = autor, sem anonimização e sem amostra mínima — o delta
é direcional, não defensável. Não existe métrica de quantas vezes o humano
corrige o output do agente após o receipt. Skills emitidas saem sem frontmatter.

## Critérios de aceite

- BENCH.md contém protocolo cego (juiz ≠ autor, anonimização, n mínimo).
- `override add`/`override stats` funcionam via CLI e MCP; taxa = overrides/receipts.
- Skill sem frontmatter é emitida com frontmatter válido; com frontmatter não é alterada.
- Suite completa verde; receipt gerado.
