# Nano AI Code — Community

**Transforme qualquer repositório em um projeto agent-ready.** A Nano AI Code é uma camada instalável de metodologia, skills, instruções, hooks, policies, gates, contratos e receipts para agentes de desenvolvimento — direto no seu projeto e no seu agente.

É **zero-token** (o kernel nunca chama LLM), **100% agnóstico** (defaults locais e portáteis, sem presumir fornecedor), **local-first** e **MCP-first**. Não é um sistema web: é uma camada que vive no seu repositório.

> **Objetivo da Community:** dar a um desenvolvedor ou time o **fluxo essencial da metodologia**, funcionando localmente, de graça — do primeiro `init` ao `receipt` que comprova a entrega.

## Por que usar

- **O agente para de inventar.** Comandos de build/test/lint vêm de um catálogo; o agente executa, não adivinha.
- **Toda entrega tem prova.** Cada tarefa concluída gera um *receipt* portátil e auditável.
- **Guardrails de verdade.** Gates determinísticos bloqueiam secret, `no-verify`, código sem cobertura e conclusão sem evidência.
- **Funciona offline.** Sem conta, sem token, sem rede obrigatória.
- **Qualquer stack, qualquer IDE.** Regras data-driven e projeção para vários agentes.

## O que a Community entrega

- **Instalação em um projeto** (`nanoctl init`) e uso **local e offline**.
- **Detecção de stack** e contexto executável do projeto.
- **Fluxo essencial (SDD):** `init` → `start` → `check` → `accept` → `receipt`.
- **Gates fundamentais:** tamanho de arquivo e de função, cobertura, testes/lint configurados, secret-scan, bloqueio de `no-verify`, exigência de receipt.
- **Hooks:** `pre-commit`/`pre-push` e hooks nativos do agente (Stop/PreToolUse) que rodam o `check` e protegem a branch.
- **Multi-skill:** carregue várias skills; começa com a `nano-project-workflow`.
- **Policies essenciais** de qualidade e segurança + um papel de desenvolvedor.
- **MCP local do core** — o agente opera o projeto pelas tools `nano_*`.
- **Packs por stack básicos:** `generic`, JavaScript/TypeScript e Python (comandos, testes, lint, cobertura, limites e regras universais).
- **Multi-IDE:** Claude Code, Codex, Cursor, Copilot, Windsurf, Zed e JetBrains — a partir de uma fonte única (`nanoctl emit`).
- **Atualizações públicas** (GitHub Releases, SemVer, checksums).

## Como usar

Requer **Node.js ≥ 18.17**.

```bash
# instalar a CLI
npm install -g .          # (ou baixe o tarball da Release)
nanoctl doctor            # confere a instalação

# preparar um projeto
cd seu-projeto
nanoctl init              # cria o contrato operacional (.nano/, AGENTS.md, .mcp.json, hooks…)
nanoctl hooks install     # instala os git hooks com os gates

# o ciclo de trabalho
nanoctl start <issue>     # gate de entrada: a tarefa está pronta para codar?
# … você/o agente implementam …
nanoctl check             # roda todos os gates
nanoctl accept            # aceite: a entrega corresponde ao critério?
nanoctl receipt           # gera a evidência portátil
```

No Claude Code (e agentes compatíveis), o `init` registra o servidor MCP `nano-flow` em `.mcp.json` — o agente descobre as tools `nano_*` automaticamente.

### Comandos

```text
nanoctl init        nanoctl start        nanoctl accept
nanoctl detect      nanoctl check        nanoctl receipt
nanoctl emit        nanoctl doctor       nanoctl hooks install
nanoctl sync        nanoctl mcp
```

## Exit codes

`0` sucesso · `1` gate reprovado · `2` erro operacional.

## Licença

**Apache-2.0** — uso, modificação e distribuição livres, inclusive comerciais, preservando os avisos da licença. Ver [`LICENSE`](LICENSE) e [`NOTICE`](NOTICE).

---

## 🚀 Nano AI Code Professional

Quando a metodologia deixa de ser um hábito individual e vira **operação de squad e empresa**, o **Professional** entra — instalado por cima da Community, sem fork:

- **Inteligência & métricas:** Intelligence MCP, coleta de estatísticas, **PostgreSQL analítico**, **Metabase**, dashboards e **relatórios técnicos e executivos**.
- **Escala:** gestão **multi-squad** e **multi-repositório**, papéis especializados, **policies organizacionais** e gates avançados.
- **Governança:** rastreabilidade completa, benchmarks, análise histórica e de maturidade, change requests remotos (GitHub/GitLab/Bitbucket).
- **Packs avançados por stack:** Next.js, NestJS, React, Node APIs, FastAPI/Django, Spring, .NET, Go, Rust, microsserviços, monorepos, segurança e compliance.
- **Operação:** atualizações privadas e assinadas, implantação, onboarding, **treinamento** e **suporte/SLA**.

Meça a evolução do seu time, padronize a entrega e transforme qualidade em dado.

**Fale com a gente:** [nanoai.com.br](https://nanoai.com.br) · **[Conhecer o Professional →](https://nanoai.com.br)**
