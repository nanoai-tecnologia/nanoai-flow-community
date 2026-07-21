# Neutralidade total e observabilidade declarativa

Status: done
Spec: 003-neutralidade-total-e-observabilidade-declarativa
Milestone: M2
Branch: feat/5-contexto-executavel-portatil

## Arquivos permitidos
- src/**
- tests/**
- docs/**
- specs/003-neutralidade-total-e-observabilidade-declarativa/**
- .nano/**
- README.md
- package*.json
- extension/**
- schemas/**

## Arquivos proibidos
- .nano/receipts/** (exceto receipt final gerado pelo kernel)
- arquivos de aplicação fora do repositório
- credenciais e configuração externa de observabilidade

## DoD
- [x] Static/lint equivalente passou
- [x] Testes passaram
- [x] Contratos atualizados quando aplicável
- [x] nano.run_check passou
- [x] Receipt `2026-07-17T01-57-14-102Z` gerado
