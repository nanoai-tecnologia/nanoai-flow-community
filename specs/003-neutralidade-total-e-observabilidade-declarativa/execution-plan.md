# Plano de execução — neutralidade-total-e-observabilidade-declarativa

> Documento vivo. Use em mudanças complexas ou longas e mantenha as seções atualizadas. Siga `.agent/PLANS.md`.

## Propósito

Ao final, um projeto novo recebe um núcleo local e portátil, escolhe explicitamente qualquer integração externa e não consegue declarar maturidade máxima sem resolver a responsabilidade de observabilidade. O próprio Nano Flow demonstra isso com gates, testes e receipt.

## Progresso

- [x] (2026-07-17) Auditar identidade, defaults, adapters e ausência de contrato de observabilidade.
- [x] (2026-07-17) Criar spec 003 e ADR de neutralidade.
- [x] (2026-07-17) Criar issue local rastreável e passar no gate de entrada.
- [x] (2026-07-17) Implementar identidade e defaults neutros.
- [x] (2026-07-17) Implementar contratos/gates de neutralidade e observabilidade.
- [x] (2026-07-17) Atualizar documentação, templates, dogfood e testes.
- [x] (2026-07-17) Validar o check integral e aceitar 2/2 critérios rastreados.
- [x] (2026-07-17) Renomear e verificar o repositório remoto como `nano-flow` e alinhar o `origin` local.
- [x] (2026-07-17) Gerar o receipt final com zero checks falhos.

## Descobertas

- O remoto apontava para a identidade anterior e foi renomeado após os gates passarem.
- O pacote anterior usava um namespace diferente, enquanto schemas já antecipavam a identidade Nano Flow.
- Init emite todos os hosts e `detectIdes` cai em Claude; onboarding cobra sete ferramentas mesmo quando o projeto escolheu uma.
- Doctor detecta caminhos de CI específicos e assess recomenda uma implementação específica.
- Não havia vínculo de negócio no código atual, mas faltava um gate configurável que impedisse regressão.
- Não existe contrato de observabilidade nem forma genérica de comprovar que o projeto a implementou.

## Decisões

- `nano-flow` é a identidade padrão; `nanoctl` e `nano_*` ficam como interfaces estáveis.
- Defaults são `local` para integração e `agents` para contexto portátil.
- Adapters de compatibilidade podem citar produtos, mas nunca são necessários nem selecionados implicitamente.
- Observabilidade é declarativa e baseada em referências ao catálogo; o kernel não conhece ferramenta, endpoint ou credencial.
- A neutralidade é verificada por contrato e testes, não apenas afirmada no README.

## Interfaces e dependências

- `src/core/observability.js`: leitura, validação e execução opcional do contrato.
- `src/core/neutrality.js`: scan configurável de vínculos proibidos.
- `src/core/checks.js`, `doctor.js`, `assess.js`: gates e orientação.
- `manifest.js`, `templates.js`, `emitters.js`, `onboarding.js`: defaults e artefatos gerados.
- `capabilities.js`, CLI e MCP: paridade da nova capability.
- Zero dependência de runtime nova.

## Validação

TDD focalizado durante a implementação. O comando integral `nanoctl check --input specs/003-neutralidade-total-e-observabilidade-declarativa/trace-input.json` passou com todos os gates, seguido de aceite 2/2 e do receipt final.

## Resultado e retrospectiva

Identidade, package, schemas e servidor MCP convergiram para `nano-flow`; `nanoctl` e `nano_*` permaneceram compatíveis. O init agora escolhe `agents`/`local` e não materializa configuração de host específico implicitamente. Neutralidade é gate protegido contra baseline, observabilidade tem paridade CLI/MCP e executa apenas `command_ref` catalogado. A suíte chegou a 224 testes: 223 aprovados, zero falhas e um skip previsto, inclusive no piso Node 18.17 e nas linhas Node 20 e 22. O runner passou a detectar as flags do test runner disponíveis em cada versão e a recuperar falhas transitórias de subprocesso; o fluxo de worktree confirma/repara interrupções sem mascarar erro real. Doctor 100/100, trace 100%, aceite 2/2, coverage, audit, E2E, neutralidade e observabilidade passaram no mesmo check integral. O remoto e o `origin` foram confirmados com a identidade `nano-flow`, e o receipt final persistiu o fechamento com zero checks falhos.
