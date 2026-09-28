# Check rapido sem duplicacao por padrao

Status: open
Spec: 004-check-rapido-sem-duplicacao
Milestone: M3
Branch: feat/check-rapido-sem-duplicacao

## Arquivos permitidos
- src/**
- tests/**
- specs/004-check-rapido-sem-duplicacao/**
- .nano/work-items/**
- README.md
- CHANGELOG.md
- .nano/commands.yml

## Arquivos proibidos
- .nano/policies/** (guardrails: mudança exige humano)
- .nano/permissions.yml
- .nano/receipts/** (exceto receipt final gerado pelo kernel)

## DoD
- [ ] Lint passou
- [ ] Testes passaram
- [ ] Contratos atualizados quando aplicável
- [ ] nano.run_check passou
- [ ] Receipt gerado

Memo de execução entre gates, template check parallel sem test+coverage, falhas agregadas, hints por stack, advisories no doctor/assess. ADR 0007 (umbrella).
