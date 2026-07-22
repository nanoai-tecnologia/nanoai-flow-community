# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/); versionamento [SemVer](https://semver.org/).

Nano AI Code Community — kernel determinístico, zero-token, local-first e provider-neutral para engenharia AI-First. Licença **Apache-2.0**.

## [Unreleased]

## [1.5.0] - 2026-07-21

### Added
- **Separação de edição por superfície (hard split).** A Community expõe apenas a oferta Community; comandos Professional (`overview`, `assess`, `trace`, `bench`, `scope`, `observability`, `integrations`, `change-request`, `override`, `spec`, `adr`, …) ficam ocultos no `help`, negam no CLI e não aparecem em `tools/list` do MCP. Habilitados quando o overlay Professional está instalado (`.nano-pro/config.json`) ou `NANOAI_EDITION=professional`.
- `src/core/edition.js` (`detectEdition`) e helpers `offeringForCli`/`offeringForTool` em `capabilities.js`; `renderHelp(edition)`.

### Notes
- Os motores (`scope`/`neutrality`/`observability`) permanecem no core (usados pelo `check`); o gate é só na **superfície** (CLI/MCP/help), não uma trava de licença — o código continua aberto (Apache-2.0).

## [1.4.1] - 2026-07-21

### Added
- Publicação como **package privado** no **GitHub Packages**: `@nanoai-tecnologia/nano-flow` (o release workflow roda `npm publish` no `npm.pkg.github.com`).

### Changed
- Nome do pacote passa a ter escopo da org: `@nanoai-tecnologia/nano-flow`. `bin` `nanoctl`/`nano-flow` mantidos.

## [1.4.0] - 2026-07-21

### Added
- Licença **Apache-2.0** (`LICENSE` + `NOTICE`).
- Pipeline de **release público** (`.github/workflows/release.yml`): tag `vX.Y.Z` → testes → gates → `npm pack` → checksums SHA-256 → GitHub Release.

### Changed
- Repositório enxuto: artefatos gerados (`ACCEPTANCE`/`TRACE`/`START`/`OVERVIEW`/`ONBOARDING`) e projeções de IDE deixam de ser versionados (regeneráveis via `nanoctl`/`emit`).

### Fixed
- Parser YAML (`scalar`) só remove aspas quando o valor é totalmente citado (início e fim com a mesma aspa). Antes, uma aspa solta no fim era removida, quebrando comandos com aspas internas (ex.: `node -e "…"`) — o que causava classificação errada de timeout em Linux.

### Requirements
- **Node.js ≥ 20** (o `watch` usa `fs.watch` recursivo, indisponível no Node 18 em Linux). CI roda em Node 20 e 22.

## [1.3.0] - 2026-07-17

- Kernel funcional, zero-token, local-first, MCP-first: neutralidade verificável, observabilidade declarativa, rastreabilidade, aceite no-bypass, receipts portáteis, adapters opt-in e segurança de paths.
