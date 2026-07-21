# OVERVIEW

> Gerado do commit 6232fbc — regenere se mudou. (2026-07-09T18:15:05.202Z)

## Resumo

Stacks: node · 1 entry points · 0 rotas · 6 comandos · 1 specs · 1 ADRs · score = (100→100).

## Stacks detectadas

- node

Subdiretórios:
- `extension`: node

## Entry points

- `package.json` (node)

## Rotas

- (nenhuma rota detectada)

## Comandos do catálogo

- test
- static
- check
- coverage
- audit
- e2e

## Scripts do projeto

- nano
- check:self
- test
- runtime
- mcp

## Estrutura

```
.env.example
.gitignore
.mcp.json
.rules
AGENTS.md
CLAUDE.md
LICENSE
Makefile
OVERVIEW.md
package-lock.json
package.json
QUICKSTART.md
… (+2 arquivos)
.codex/
  config.toml
.cursor/
  rules/
.github/
  CODEOWNERS
  copilot-instructions.md
  PULL_REQUEST_TEMPLATE.md
.junie/
  guidelines.md
.nano/
  commands.yml
  history.jsonl
  permissions.yml
  project.yml
  agents/
  ci/
  model/
  policies/
  receipts/
  runbooks/
.windsurf/
  rules/
bin/
  nanoctl.js
contracts/
  openapi/
  schemas/
docs/
  architecture.md
  ide-first.md
  mcp.md
  provider-agnostic.md
  roadmap.md
  security.md
  adr/
examples/
  fullstack/
  legacy-php/
extension/
  .vscodeignore
  extension.js
  nano-project-kernel-1.0.0.vsix
  package.json
  README.md
  resources/
roadmap/
  milestones.yml
scripts/
  install-local.ps1
  install-local.sh
  smoke.sh
specs/
  000-template/
squad/
  dod.md
  workflow.md
src/
  cli/
  core/
tests/
  adapters.test.js
  analysis.test.js
  checks.test.js
  cli.test.js
  coverage-branches.test.js
  coverage-extra.test.js
  detect.test.js
  extras.test.js
  fusion.test.js
  governance-extra.test.js
  init.test.js
  integration.test.js
  … (+5 arquivos)
tools/
  e2e-smoke.mjs
```

## Próximos passos

- `nanoctl doctor` — score + lacunas
- `nanoctl assess` — gaps em MIGRATION.md
- `nanoctl check` — todos os gates
- `nanoctl bench` — medir ganho do contexto
