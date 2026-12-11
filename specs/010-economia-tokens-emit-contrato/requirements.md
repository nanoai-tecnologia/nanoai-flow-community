# Requisitos — economia-tokens-emit-contrato

## Funcionais

- **RF1 — Protocolo estruturado.** O protocolo emitido por `nano_start` e `nano_accept` é serializado como passos estruturados (lista numerada ou JSON de passos), não parágrafo narrativo. Cada passo: ação + tool + condição de pronto. Alvo: −30% de tokens vs a prosa atual, mesma informação.
- **RF2 — rules.md enxuto.** `.nano/model/rules.md` guarda só regras obrigatórias + ponteiro às tools; remove a narração passo a passo do fluxo SDD (que as tools emitem on-demand). Propagado via `nanoctl emit` a todos os alvos sem drift.
- **RF3 — Prefixo estável.** Payloads emitidos pelas tools colocam campos voláteis (`commit`, timestamp, ids de sessão) ao fim do objeto, com o prefixo estável no início. Nenhum campo volátil antes de conteúdo estável.
- **RF4 — Default conciso.** `detail:concise` é o default de `nano_inspect`; `full`/`deep` exigem pedido explícito. Documentado o caminho mínimo de tools para `tier:trivial`.
- **RF5 — Observation reduction.** Saídas de `nano_inspect graph` (map/symbols/callers/impact) acima de um limite são truncadas com marcador + instrução de como recarregar o payload completo sob demanda.
- **RF6 — Correção de drift.** Todo nome de tool citado em `rules.md` (e demais arquivos emitidos) corresponde a uma tool MCP real (`nano_inspect`, `nano_plan`, `nano_check`, `nano_accept`, `nano_receipt`, `nano_start`, `nano_setup`, `nano_files`).
- **RF7 — Aderência ao Design System.** Se o projeto tem um DS (detectado por sinais como `packages/ui/**`, arquivo de design tokens — `tokens.json`/`theme.*`/CSS vars —, Storybook, ou config de design declarada), o contrato emitido instrui o agente de frontend a seguir o DS: reusar componente/token existente, não inventar estilo. O DS entra como **ponteiro** ao arquivo-fonte (não re-descrito inline). Quando não há DS, a regra não dispara (condicional, zero custo de token). O escopo `allowed_paths` do agente `dev-frontend` (`packages/ui/**`) já é o gancho natural.

## Não funcionais

- **RNF1 — Gate de acurácia (bloqueante).** Nenhum corte entra sem passar no eval do corpus `harness-research-2026`/suite do projeto sem baixar a resolução/DoD. Critério análogo ao EfficientSkill: acurácia pós-corte ≥ 0,90× baseline. Corte que falha o gate é revertido.
- **RNF2 — Medição antes/depois.** Cada lever reporta tokens antes e depois (contagem por `tiktoken` ou equivalente) no receipt. Sem medição não há aceite ("medição cega" é anti-padrão — ver spec 001).
- **RNF3 — Zero drift entre IDEs.** Qualquer mudança em arquivo emitido vem de `.nano/model/` + `nanoctl emit`, nunca editando o arquivo propagado direto.
- **RNF4 — Portabilidade.** Nada presume fornecedor de SCM/CI/host (regra 8 do contrato).

## Regras de negócio

- Economia de token nunca sobrepõe o DoD: pronto continua pronto. Em conflito, o DoD vence e o corte é descartado.
- Mudança no contrato emitido respeita `.nano/policies/` e `.nano/permissions.yml`.
- Merge/deploy em produção é humano (regra 6).
