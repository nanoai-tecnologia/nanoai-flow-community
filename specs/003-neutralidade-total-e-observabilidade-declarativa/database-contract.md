# Contrato de banco — neutralidade-total-e-observabilidade-declarativa

## Tabelas e entidades

Não aplicável. Os contratos são arquivos versionados no repositório.

## Relações e constraints

`command_ref` referencia uma chave existente em `.nano/commands.yml`; runbooks são paths relativos dentro do projeto.

## Migrations previstas

Migração aditiva por `nanoctl sync --apply`; arquivos customizados não são sobrescritos.
