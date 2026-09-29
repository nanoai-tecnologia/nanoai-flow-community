# Plano de execução — check rápido sem duplicação

> Documento vivo. Use em mudanças complexas ou longas e mantenha as seções atualizadas. Siga `.agent/PLANS.md`.

## Propósito

Suíte rodando 1× por `check` e etapas independentes em paralelo, por padrão, sem quebrar catálogos existentes.

## Progresso

- [x] Spec 004, work item, gate `start`
- [x] `progress.js` + `runner.js`: `parallel`, memo por invocação (promise por nome), `failed` agregado, `↺` no reuso
- [x] `checks.js`: memo em `runCheck`; gates coverage/audit/e2e e accept reaproveitam; policy `reuse_check_results`
- [x] Template: `check` paralelo sem `test`
- [x] `stack-defs`: `hints` + gate coverage no pack `python`
- [x] `check-advisories.js` + doctor/assess/cli
- [x] Testes (`gate-parallel`, `check-fast`, `check-advisories`), CHANGELOG
- [x] Catálogo da Community: `check` paralelo (coverage + static)
- [x] `check` → `accept` → receipt `2026-09-28T20-12-28-883Z` → PR (Community) + PR do umbrella (ADR 0007 + guia, nanoai-tecnologia/nanoai-flow#14)

## Descobertas

- Porte a partir do kernel `nano-flow` (jeanstayne/nano-flow#16): históricos divergem; a Community não tinha `parallel`, progresso por etapa nem dedupe do accept por comando.
- O teste de concorrência com limite fixo (1200ms) é instável no Windows (spawn ~0,7–1s); virou comparação relativa ao serial do mesmo catálogo.
- `commands run test` "travou" >20 min: sob carga a suíte estourou o timeout, e `runShell` tratava o timeout como transitório porque a saída da própria suíte contém "access is denied" — até 3× o timeout (mais 3× internos do `test-suite.mjs`). Corrigido: timeout nunca é re-executado; `test`/`coverage` com 600s.
- Guardar a *promise* no memo dedupa também filhos concorrentes com o mesmo nome.

## Decisões

- Reuso automático por padrão, não flag só para coverage. Ver ADR 0007 (umbrella).
- `pytest -n auto` só como dica: sem pytest-xdist quebra (`unrecognized arguments: -n`).
- Advisories fora do score do doctor.

## Interfaces e dependências

- `runCommand(root, name, { memo })`, `runComposed(root, name, { memo })` → `{ ..., failed }`.
- `doctorScore().advisories`, `checkAdvisories(root)`.
- Policy `reuse_check_results`.

## Validação

- `commands run test` e `commands run static`.
- `check` completo.

## Resultado e retrospectiva

- `nanoctl check` da Community: 334s com a suíte rodando 1× (`quality:coverage` reused), sob carga de outro processo na máquina (coverage 305s — teria estourado o timeout antigo de 300s).
- Receipt: accept roda `coverage` e o `check` composto + gate reaproveitam (`↺ coverage`): 1 execução da suíte para accept + check + gate.
- Evolução: `max_parallel`; detecção de ciclo no caminho paralelo; retry do `test-suite.mjs` também amplifica falha real quando a saída contém texto "transitório".
