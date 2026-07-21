# ONBOARDING — primeiro dia

> Gerado do commit 20a1272 (2026-07-09T18:48:30.918Z). Regenere com `nanoctl onboarding`.

## 1. O projeto em um minuto

Stacks: **node** · entry points: `package.json` · maturidade atual: **100/100** (0 gaps abertos em MIGRATION.md).

## 2. Setup

```bash
nanoctl doctor                 # score de maturidade e o que falta
nanoctl check                  # todos os gates — precisa estar verde antes de mexer
```

## 3. Comandos do dia a dia

- `nanoctl commands run check` → undefined
- `nanoctl commands run test` → node --test tests/*.test.js
- `nanoctl commands run coverage` → node --test --experimental-test-coverage --test-coverage-lines=80 --test-coverage-branches=80 --test-coverage-functions=80 tests/*.test.js
- `nanoctl commands run e2e` → node tools/e2e-smoke.mjs
- `nanoctl commands run audit` → npm audit --audit-level=high

Nunca invente comando: o catálogo (`.nano/commands.yml`) é a fonte. Agentes usam `nano.list_commands`.

## 4. Como trabalhamos

Ideia → Brief → Spec → Work item → Branch/Worktree → Código → `check` → `receipt` → PR → Review → Merge humano.

DoD em `squad/dod.md`. Decisões em `docs/adr/`. Papéis e escopos em `.nano/agents/`.

## 5. Sua primeira task

1. Nenhum gap pendente. Comece pela próxima feature: `nanoctl spec create <nome>` e depois `nanoctl work-item create <título> --spec <id>`.

## 6. Quem procurar

- `*` → @time-core
- `.github/` → @tech-lead
- `.nano/` → @tech-lead
- `contracts/` → @tech-lead
- `docs/adr/` → @tech-lead

## 7. Checklist do primeiro dia

- [ ] Setup rodou e `nanoctl check` está verde
- [ ] Li as regras (CLAUDE.md / AGENTS.md — vêm de `.nano/model/rules.md`)
- [ ] Li OVERVIEW.md (o que o sistema é) e MIGRATION.md (o que falta)
- [ ] Entendi o fluxo: spec → work-item → worktree → check → receipt → PR
- [ ] Criei minha worktree: `nanoctl worktree create feat <id> "<título>"`
- [ ] Fechei minha primeira task com receipt