# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/); versionamento [SemVer](https://semver.org/).

Nano AI Code Community — kernel determinístico, zero-token, local-first e provider-neutral para engenharia AI-First. Licença **Apache-2.0**.

## [Unreleased]

### Added
- **Spec 006 M1 — capacidade e semáforo.** `nanoctl inspect --resources` / `nano_inspect_project { resources: true }` mede CPU (amostrada por `os.cpus()`, porque `loadavg` é zero no Windows), memória, processos de agente declarados em `resources.agent_processes` e o custo histórico por comando (`.nano/cache/runs.jsonl`), e recomenda sessões, subagents e comandos pesados com teto humano de 3–4 sessões, cota do provedor (`provider_limits`) e `OLLAMA_NUM_PARALLEL` para `local_model`. Comandos `heavy: true` (template: `test`, `coverage`, `build`, `e2e`) passam por um semáforo entre sessões e worktrees em `~/.nano/slots`, com limpeza de vaga órfã, fila com timeout e fail-open; respeitado por `parallel: true`, sem vaga para resultado reaproveitado.
- **Spec 006 M2 — contexto estável.** Gates `context:cache-stable` (data, UUID, hash, timestamp, caminho absoluto, contador em arquivo emitido), `context:budget` (`AGENTS.md`/`CLAUDE.md` ≤ 100 linhas e 12.000 bytes; skill ≤ 3 módulos) e `context:fresh` (link ou arquivo citado que não existe), com limites e allowlists em `quality.yml`. Teste de determinismo do `emit`.
- **Spec 006 M3 — grafo e testes afetados.** Imports por linguagem (JS/TS, Python, PHP, Go, Java) em `.nano/cache/graph.json` incremental por hash; consultas `deps`, `dependents`, `impact` e `map` (`nano_overview { graph }`, `nanoctl graph`); `check --affected` roda só os testes que alcançam o diff (suíte completa em config/lockfile/catálogo/policy ou arquivo fora do grafo) e o receipt afetado não é prova de verificação; `start` entrega os testes que cobrem os arquivos da issue.
- **Spec 006 M4 — memória do repositório.** `decisions` no receipt (renderizadas em `agent-decisions.md`) e `nanoctl memory build` / `nano_generate_receipt { memory: "build" }`: `.nano/memory/entries.jsonl` incremental e determinístico a partir de decisões, overrides e falhas recorrentes, `index.md` ≤ 60 linhas, entradas com arquivo removido expiram e nada vira regra emitida sem aprovação.
- **Runner paralelo (spec 004).** `parallel: true` num comando composto roda os filhos diretos concorrentes e reporta **todas** as falhas; filho composto sem a flag roda em série (isola cadeias com dependência de artefato). Progresso por etapa em stderr (`▶`/`✔`/`✘`; `NANO_QUIET=1` silencia).
- `doctor.advisories` (fora do score) e itens `low`/`desempenho` no `assess`: avisam suíte rodando 2× no `check` e `check` serial com ≥3 filhos.
- `hints` em `stack-defs`, emitidos como comentário `# dica:` no catálogo. O pack `python` sugere `pytest -n auto` (pytest-xdist) e ganha gate `coverage: pytest --cov --cov-fail-under=80`.

### Changed
- **`check` rápido e sem duplicação por padrão (ADR 0007 do umbrella).** Num projeto real o `nanoctl check` levava 12–19 min porque a suíte unitária rodava 3× em série: `test` e `coverage` no `check` do template, e depois o gate `min_coverage` rodava `coverage` de novo. Agora cada comando do catálogo roda **no máximo uma vez por invocação**: os gates `coverage`/`audit`/`e2e` e os `testCommandRef` do `accept` reaproveitam o resultado (inclusive falha), marcado com `reused: true` e `↺ nome (reaproveitado)` no progresso. Opt-out: `reuse_check_results: {enabled: false}` em `quality.yml`.
- **Template do catálogo:** `check` gerado com `parallel: true`, compondo `lint`, `typecheck`, `coverage`, `build` (sem `test`: `coverage` roda a mesma suíte). Catálogos existentes sem `parallel` continuam seriais.
- **Falhas agregadas:** o resultado composto traz `failed: [...]` e `commands:check` nomeia todas as etapas que falharam.
- Catálogo da própria Community: `check` paralelo com `coverage` + `static` (suíte 1×); `test`/`coverage` com timeout de 600s.

- **Edições por comprador: Community e Enterprise (ADR 0008 do umbrella).** A Community passa a ser o core inteiro para quem desenvolve e para o repositório; o Enterprise é a visão da empresa (times, velocidade de entrega, ranking de times, dados agregados). "Professional" deixa de ser edição e vira o plano de entrada do Enterprise.
  - **Oferta Community:** `spec`, `adr`, `work-item`, `trace`, `overview`, `assess`, `onboarding`, `onboarding-score`, `bench`, `doctor` completo e o restante do motor (`scope`, `observability`, `integrations`, `override`, `milestone`, `brief`, `decision`, `worktree`, `scaffold`, `baseline`, `ci`, `watch`, `change-request` local). Nada fica oculto no `help`, negado no CLI ou fora de `tools/list` na Community.
  - **`doctor` completo na Community:** maturidade em 5 níveis, histórico local (`--save`) e `--check-update`. O modo básico (`doctorScore({ basic: true })`, ADR 0004 §5) foi removido.
  - **`change-request` remoto (GitHub/GitLab/Bitbucket) é Enterprise:** na Community o pedido com provider remoto é registrado localmente em `.nano/change-requests/` com `providerFallback` e um `notice`; nenhuma chamada de rede sai.
  - **Valores de edição:** `EDITIONS = ['SHARED_CORE', 'COMMUNITY', 'ENTERPRISE']` e `OFFERINGS = ['COMMUNITY', 'ENTERPRISE']`; `PROFESSIONAL` virou `ENTERPRISE` e `ENTERPRISE_FUTURE` deixou de existir. `detectEdition` devolve `'community'` ou `'enterprise'`.
  - **Ficam no overlay (ADR 0004 §6, mantida pela ADR 0008):** packs avançados por stack — os 16 packs (laravel, cakephp, spring, django, fastapi, flask, rails, node-monorepo, nextjs, node-vue, go, rust, ruby, php-composer, java-maven, dotnet) saíram de `stack-defs.js` e entram pelo ponto de extensão `.nano/stacks.json`; a Community distribui `generic`, `node` (JS/TS) e `python`. Também ficam no overlay os papéis especializados (dev-backend, dev-frontend, integration-qa, reviewer, security; o `init` da Community instala só o papel genérico `developer`), as policies organizacionais, o Intelligence MCP e a skill `nanoai-flow-intelligence`.

### Deprecated
- `NANOAI_EDITION=professional` continua aceito como `enterprise` por uma versão minor; use `NANOAI_EDITION=enterprise`. A config do overlay segue em `.nano-pro/config.json`.

### Fixed
- **Incorporação da linha `nano-flow` (ADR 0008 §7 do umbrella).** Correções que só existiam na linha congelada `jeanstayne/nano-flow`:
  - **stop-gate respeita `stop_hook_active`.** Num Stop já bloqueado uma vez, o hook libera (exit 0) em vez de travar o host em loop quando o vermelho depende de decisão humana. Só o booleano literal `true` libera; stdin vazio, inválido ou ausente preserva o bloqueio. Teste de drift garante que `.nano/hooks/stop-gate.mjs` é idêntico ao template do gerador (independente de CRLF/LF).
  - **`exclude:` no `quality.yml`** para artefato de build **versionado** (bundle que o deploy consome sem rodar o empacotador), o caso que o `.gitignore` não cobre. Gates de tamanho e os scans de segredo, debug e injeção honram a mesma exclusão (`src/core/sources.js`).
  - **Identidade estável da violação de função:** a assinatura passa a ser `function:<arquivo>:<nome>` em vez de `:<linha>`, então inserir linhas acima de uma função baselinada não ressuscita a violação. Baselines antigos (por linha) continuam reconhecidos via `legacy`; função anônima continua na linha.
  - Sem equivalente a portar: o filtro por `.gitignore` e submódulo já vive em `listFiles` (`git ls-files`, sem escrita em stdin, então o crash de `gitQuery` coberto por `git-query-stdin` não existe aqui) e o fallback de `fs.watch` por diretório era para Node 18, abaixo do `engines: >=20` desta linha.
- **`--help`/`-h` em qualquer subcomando é sem efeitos colaterais (D65).** O parser não conhecia `--help`: `nanoctl emit --help` executava um `emit` real e criava `CLAUDE.md`/`AGENTS.md` em subdiretórios do projeto; `watch`, `mcp` e `runtime start` subiam processos. Agora `--help`/`-h` é uma regra única do parser — nunca consumida como valor de outra flag — e o dispatcher imprime o help do subcomando (ou o global) e sai com 0 antes de despachar qualquer comando ou do gate de edição. Teste table-driven cobre todo subcomando registrado com snapshot do filesystem antes/depois.
- **Timeout não é mais re-executado.** `runShell` tratava um comando que estourou o timeout como falha transitória quando a saída continha "access is denied"/"permission denied" — o que a própria suíte imprime nos testes de retry — e o rodava até 3× o timeout. Timeout agora devolve na primeira tentativa.

### Notes
- Nenhum módulo de `src/core` saiu: o motor de stacks, de papéis e o `doctorScore` completo continuam no core compartilhado. Mudou a **oferta**, não a arquitetura.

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
