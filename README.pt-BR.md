<h1 align="center">Nano AI Code — Community</h1>

<p align="center"><strong>Transforme qualquer repositório em um projeto agent-ready.</strong></p>

<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg">
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20-brightgreen">
  <img alt="Zero-token" src="https://img.shields.io/badge/kernel-zero--token-8A2BE2">
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-sim-success">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-first-000000">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Português</b>
</p>

<p align="center">
  <a href="#por-que">Por quê</a> ·
  <a href="#o-que-voce-recebe">Recursos</a> ·
  <a href="#como-funciona">Como funciona</a> ·
  <a href="#instalacao">Instalação</a> ·
  <a href="#inicio-rapido">Início rápido</a> ·
  <a href="#professional">Professional</a>
</p>

---

O **Nano AI Code** é uma camada instalável de metodologia, skills, instruções, hooks, policies, gates, contratos e receipts para agentes de desenvolvimento — dentro do seu repositório e do seu agente. É **zero-token** (o kernel nunca chama LLM), **100% agnóstico** (defaults locais e portáteis, sem presumir fornecedor), **local-first** e **MCP-first**. Não é um sistema web: vive no seu repo.

> **Para que serve a Community:** dar a um desenvolvedor ou time o **método essencial**, funcionando localmente, de graça — do primeiro `init` ao `receipt` que comprova a entrega.

## Por quê

- **O agente para de inventar.** Comandos de build/test/lint vêm de um catálogo; o agente executa, não adivinha.
- **Toda entrega tem prova.** Cada tarefa concluída gera um *receipt* portátil e auditável.
- **Guardrails de verdade.** Gates determinísticos bloqueiam secret, `no-verify`, código sem cobertura e conclusão sem evidência.
- **Funciona offline.** Sem conta, sem token, sem rede obrigatória.
- **Qualquer stack, qualquer IDE.** Regras data-driven projetadas para vários agentes a partir de uma fonte única.

## O que você recebe

- **Instalação em um projeto** (`nanoctl init`), uso **local e offline**.
- **Fluxo essencial (SDD):** `init` → `start` → `check` → `accept` → `receipt`.
- **Gates fundamentais:** tamanho de arquivo e função, cobertura, testes/lint, secret-scan, bloqueio de `no-verify`, exigência de receipt.
- **Hooks:** `pre-commit`/`pre-push` e hooks nativos do agente (Stop/PreToolUse) que rodam o `check` e protegem a branch.
- **Multi-skill:** carregue várias skills; começa com a `nano-project-workflow`.
- **Policies essenciais** de qualidade e segurança + um papel de desenvolvedor.
- **MCP local do core** — o agente opera o projeto pelas tools `nano_*`.
- **Packs por stack básicos:** `generic`, JavaScript/TypeScript e Python.
- **Multi-IDE:** Claude Code, Codex, Cursor, Copilot, Windsurf, Zed e JetBrains — de uma fonte única (`nanoctl emit`).
- **Releases públicas** (GitHub Releases, SemVer, checksums).

## Como funciona

```text
  init ──▶ start ──▶  (você/agente implementam)  ──▶ check ──▶ accept ──▶ receipt
   │        │                                          │         │          │
 contrato   gate DoR                                 gates     gate DoD   evidência
 em .nano/  (pronta p/ codar?)                (tamanho, secret, (entrega   portátil
                                               injection,        bate com
                                               cobertura…)       o critério?)
```

O kernel prova fatos mecanizáveis de forma determinística e nunca chama LLM. Seu agente raciocina; o Nano AI Code define e verifica o contrato operacional.

## Instalação

Requer **Node.js ≥ 20**.

```bash
npm install -g .        # ou instale o tarball de uma Release
nanoctl doctor          # confere a instalação
```

## Início rápido

```bash
cd seu-projeto
nanoctl init            # cria o contrato operacional (.nano/, AGENTS.md, .mcp.json, hooks…)
nanoctl hooks install   # instala os git hooks com os gates

nanoctl start <issue>   # gate de entrada: a tarefa está pronta para codar?
# … você / o agente implementam …
nanoctl check           # roda todos os gates
nanoctl accept          # aceite: a entrega corresponde ao critério?
nanoctl receipt         # gera a evidência portátil
```

No Claude Code (e agentes compatíveis), o `init` registra o servidor MCP `nano-flow` em `.mcp.json` — o agente descobre as tools `nano_*` automaticamente.

### Comandos

```text
nanoctl init      nanoctl start     nanoctl accept
nanoctl detect    nanoctl check     nanoctl receipt
nanoctl emit      nanoctl doctor    nanoctl hooks install
nanoctl sync      nanoctl mcp
```

**Exit codes:** `0` sucesso · `1` gate reprovado · `2` erro operacional.

## Licença

**Apache-2.0** — uso, modificação e distribuição livres, inclusive comerciais, preservando os avisos da licença. Ver [`LICENSE`](LICENSE) e [`NOTICE`](NOTICE).

---

<h2 id="professional">🚀 Nano AI Code Professional</h2>

Quando o método deixa de ser hábito individual e vira **operação de squad e empresa**, o **Professional** entra — instalado por cima da Community, sem fork:

- **Inteligência & métricas:** Intelligence MCP, coleta de estatísticas, **PostgreSQL analítico**, **Metabase**, dashboards e **relatórios técnicos e executivos**.
- **Escala:** gestão **multi-squad** e **multi-repositório**, papéis especializados, **policies organizacionais** e gates avançados.
- **Governança:** rastreabilidade completa, benchmarks, análise histórica e de maturidade, change requests remotos (GitHub/GitLab/Bitbucket).
- **Packs avançados por stack:** Next.js, NestJS, React, Node APIs, FastAPI/Django, Spring, .NET, Go, Rust, microsserviços, monorepos, segurança e compliance.
- **Operação:** atualizações privadas e assinadas, implantação, onboarding, **treinamento** e **suporte/SLA**.

Meça a evolução do seu time, padronize a entrega e transforme qualidade em dado.

**Fale com a gente:** [nanoai.com.br](https://nanoai.com.br) · **[Conhecer o Professional →](https://nanoai.com.br)**
