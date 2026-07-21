# Nano AI Code — Community

Edição **gratuita** e **open-core**. Objetivo: permitir que um desenvolvedor ou pequeno time **experimente o método básico** da Nano AI Code, localmente, em um projeto. **Não é um sistema web.**

Permanece **zero-token** (o kernel nunca chama LLM), **100% agnóstico** (defaults locais e portáteis), **local-first** e **MCP-first**.

> Regra (ADR 0004): **Community demonstra e permite usar o método básico em um projeto. Professional transforma o método em operação de squad e empresa.**
>
> A documentação geral não fica aqui: o `README` é o único doc público da Community. Guias, arquitetura e ADRs ficam no umbrella; docs de cliente, no Professional.

## Inclui (oferta Community)

- Instalação em um projeto e uso **local/offline**.
- Detecção básica de stack.
- **Múltiplas skills** (a Community é multi-skill), começando pela seed `nano-project-workflow`. O diferencial Pro é o *conteúdo* das skills avançadas (que vivem no overlay privado), não a quantidade.
- Policies essenciais de qualidade e segurança; hooks básicos.
- **Fluxo mínimo:** `init` → `start` → `check` → `accept` → `receipt`.
- **Gates essenciais:** tamanho de arquivo, tamanho de função, coverage, lint/testes configurados, secret-scan, bloqueio de `no-verify`, exigência de receipt.
- Um papel genérico de desenvolvedor.
- MCP **local do próprio core**; integração com Claude Code e agentes compatíveis.
- `doctor --basic` (instalação válida, policies presentes, hooks instalados, comandos configurados, gates aprovados, receipt existente).
- Superfície de comandos: `init`, `detect`, `emit`, `sync`, `start`, `check`, `accept`, `receipt`, `hooks install`, `doctor --basic`, `mcp`.
- Packs por stack **básicos**: `generic`, JavaScript/TypeScript básico, Python básico (comandos padrão, testes, lint, coverage, limites, regras universais).
- Documentação comunitária; atualizações públicas. **Sem suporte comercial.**

## NÃO inclui (é Professional)

Metabase · PostgreSQL analítico · Intelligence MCP · telemetria centralizada · dashboards · relatórios executivos · `doctor` empresarial completo · `overview`/`assess`/`onboarding`/`bench`/`trace` avançados · gestão multi-squad · papéis especializados · policies organizacionais · packs avançados por stack · change requests remotos · benchmarks · análise histórica · atualização privada/assinada · treinamento/implantação · suporte/SLA.

## Nota de arquitetura

Alguns motores (`scope`, `neutrality`, `observability`) permanecem no SHARED_CORE por acoplamento ao `check`, mas **não são ofertados, documentados nem emitidos** na Community — a configuração avançada, a gestão e os serviços são exclusivos do Professional (ver `nano-flow/docs/adr/0004`).

## Licença

A definir no lançamento (MIT/Apache-2.0 candidatas). Enquanto privado, não redistribuir.
