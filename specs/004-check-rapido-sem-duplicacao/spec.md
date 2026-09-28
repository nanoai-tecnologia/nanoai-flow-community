# Spec: check rápido sem duplicação

## Objetivo

Tornar o `nanoctl check` rápido e sem execução duplicada da suíte **por padrão** nos projetos gerados/adotados pelo kernel. Caso real (nano-pupilometer): `check` levava 12–19 min porque a suíte unitária rodava 3× em série.

## Escopo

1. **Runner paralelo.** `parallel: true` num comando composto roda os filhos diretos concorrentes; progresso por etapa em stderr (`▶`/`✔`/`✘`, silencia com `NANO_QUIET=1`).
2. **Reuso de resultados entre gates.** Dentro de uma invocação de `runCheck`, um comando do catálogo já executado (pelo `check` composto, pelo `accept` ou por outro gate) não roda de novo: `quality:coverage`, `security:dependencies` e `quality:e2e-smoke` reaproveitam o resultado. Opt-out por policy `reuse_check_results: {enabled: false}`.
3. **Template de catálogo.** O `check` gerado por `nanoctl init` passa a ter `parallel: true` e compõe `lint`, `typecheck`, `coverage`, `build` — sem `test`, porque `coverage` roda a mesma suíte.
4. **Todas as falhas reportadas.** O resultado composto expõe `failed: [...]` (serial e paralelo) e o gate `commands:check` nomeia todas as etapas que falharam.
5. **Orientação por stack.** `stack-defs` ganha `hints` emitidos como comentário no catálogo; o pack `python` sugere `pytest -n auto` (pytest-xdist) e ganha gate `coverage: pytest --cov --cov-fail-under=80`.
6. **Diagnóstico.** `doctor` expõe `advisories` (fora do score) e `assess` os lista como itens `low`: suíte rodando 2× no `check` e `check` serial com ≥3 filhos diretos.
7. Testes e CHANGELOG. Guia e ADR ficam no umbrella (docs não moram na Community).

## Não-escopo

- Limite de concorrência (`max_parallel`) no modo paralelo — fica como evolução.
- Paralelizar filhos compostos aninhados (continuam em série: isolam cadeias com dependência de artefato).
- Migrar catálogos existentes: sem `parallel`, o `check` continua serial e para no 1º erro.

## Contexto

- A Community não tinha `parallel` no runner; o kernel `nano-flow` já tinha (opt-in), mas o template não o emitia.
- `CHECK_BLOCK` compõe `test` **e** `coverage`; depois `coverageGate` roda `coverage` de novo: 3 execuções.
- O próprio catálogo da Community fazia o mesmo: `check` = `test` + `static`, e o gate `min_coverage` roda `coverage` depois.
- Decisão registrada no ADR 0007 do umbrella `nanoai-flow` (`docs/adr/0007-check-paralelo-por-padrao-e-reuso-de-resultados-entre-gates.md`).

## Critérios de aceite

Ver `acceptance-criteria.md`.
