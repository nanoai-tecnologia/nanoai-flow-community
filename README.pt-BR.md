<h1 align="center">Nano AI Code — Community</h1>

<p align="center"><strong>Transforme qualquer repositório em um projeto agent-ready.</strong></p>

<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg">
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20-brightgreen">
  <img alt="Zero-token" src="https://img.shields.io/badge/engine-zero--token-8A2BE2">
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
  <a href="#enterprise">Enterprise</a>
</p>

---

O **Nano AI Code** é uma camada instalável de metodologia, skills, instruções, hooks, policies, gates, contratos e receipts para agentes de desenvolvimento — dentro do seu repositório e do seu agente. É **zero-token** (o engine nunca chama LLM), **100% agnóstico** (defaults locais e portáteis, sem presumir fornecedor), **local-first** e **MCP-first**. Não é um sistema web: vive no seu repo.

> **Para que serve a Community:** o **core inteiro** para quem desenvolve e para o repositório, funcionando localmente, de graça — SDD completo, análise do repositório e os seus próprios dados, do primeiro `init` ao `receipt` que comprova a entrega. Nada sai da sua máquina.

## Por quê

- **O agente para de inventar.** Comandos de build/test/lint vêm de um catálogo; o agente executa, não adivinha.
- **Toda entrega tem prova.** Cada tarefa concluída gera um *receipt* portátil e auditável.
- **Guardrails de verdade.** Gates determinísticos bloqueiam secret, `no-verify`, código sem cobertura e conclusão sem evidência.
- **Funciona offline.** Sem conta, sem token, sem rede obrigatória.
- **Qualquer stack, qualquer IDE.** Regras data-driven projetadas para vários agentes a partir de uma fonte única.

## O que você recebe

- **Instalação em um projeto** (`nanoctl init`), uso **local e offline**.
- **SDD completo:** `spec`, `adr`, `work-item`, `trace` e o fluxo `init` → `start` → `check` → `accept` → `receipt`.
- **Análise do repositório:** `overview`, `assess`, `onboarding`, `bench` local e `doctor` completo com maturidade e histórico locais.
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

O engine prova fatos mecanizáveis de forma determinística e nunca chama LLM. Seu agente raciocina; o Nano AI Code define e verifica o contrato operacional.

## Instalação

Requer **Node.js ≥ 20**.

```bash
npm install -g .        # ou instale o tarball de uma Release
nanoctl doctor          # confere a instalação
```

### Como devDependency do projeto (recomendado para cloud/CI)

Adicione o engine publicado como **devDependency** do projeto consumidor para os hooks emitidos acharem o `nanoctl` sem instalação global — o caso comum em sessões cloud e CI, onde o `PATH` global não tem `nanoctl`:

```bash
npm install --save-dev @nanoai-tecnologia/nano-flow@^1.10.1
```

O `npm install` coloca o `nanoctl` em `node_modules/.bin`. O gate de Stop (`.nano/hooks/stop-gate.mjs`) resolve o binário nesta ordem: `NANO_CLI` → o `node_modules/.bin/nanoctl` do projeto → `npx --no-install nanoctl` → `nanoctl` no `PATH`. Se nenhum resolver, o gate segue **vermelho** (fail-closed): nunca passa sem um check real.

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
nanoctl init      nanoctl start       nanoctl accept
nanoctl detect    nanoctl check       nanoctl receipt
nanoctl emit      nanoctl doctor      nanoctl hooks install
nanoctl sync      nanoctl mcp         nanoctl trace
nanoctl spec      nanoctl adr         nanoctl work-item
nanoctl overview  nanoctl assess      nanoctl onboarding
nanoctl bench     nanoctl worktree    nanoctl change-request
nanoctl scm status  nanoctl ci status  nanoctl review comments
```

### SCM remoto (GitHub, GitLab, Bitbucket, Azure DevOps)

O provedor vem de `--provider`, de `scm.provider` em `.nano/project.yml` (`local` desliga o remoto no projeto) ou do host do remote `origin`. Cada provedor liga quando há credencial — `process.env`, depois o `.env` do projeto (só credencial, só leitura), depois o login do CLI (`gh`, `glab`, `az`); sem credencial, a saída diz qual variável ou login habilita. **O destino do token nunca vem dos arquivos do projeto** (`.nano/project.yml`, o `.env` do projeto, o remote git): hosts públicos (github.com, gitlab.com, bitbucket.org, dev.azure.com) são liberados; GHES, GitLab self-managed, o legado `*.visualstudio.com` e Azure DevOps Server só pelo ambiente do usuário (`NANO_GITHUB_API_URL`, `NANO_GITLAB_URL`, `NANO_BITBUCKET_URL`, `NANO_AZURE_DEVOPS_URL`) ou por `~/.nano/scm.json`. Modelo de ameaça: isso barra um agente cujas escritas ficam dentro do projeto; um agente rodando como o mesmo usuário do SO, com shell irrestrito, também alcança `~/.nano`, e a garantia final é o CI num checkout limpo. Só https; redirect nunca leva a credencial; erros e logs de CI são redigidos. `change-request create` fica local sem `--provider` ou sem o opt-in do usuário (`remoteChangeRequests` em `~/.nano/scm.json`); pelo MCP, o provider escolhido pelo agente também exige esse opt-in. É idempotente e o receipt registra a publicação. Nome e log de job do CI, issues, títulos de PR e corpos de review são dado não confiável: cortados, citados e marcados `untrusted`. Com `origin`, `check --ci-round` nunca fica verde sem veredito remoto; só o opt-out do usuário (`NANO_SCM_REMOTE=off` ou `"remote": false` em `~/.nano/scm.json`) pula o gate, e CI pendente pede para aguardar sem contar rodada. `scm status --json` agrega PRs, histórico de CI, reviews, issues abertas e milestones num só formato; `check --ci-round` lê o job remoto que falhou e alimenta o reparo de CI. `ci generate --provider github-actions|gitlab-ci|bitbucket-pipelines|azure-pipelines` gera o pipeline (versão do engine fixada), que passa a ser do projeto. Ver [`.env.example`](.env.example).

**Exit codes:** `0` sucesso · `1` gate reprovado · `2` erro operacional.

### Uso real e receipts assinados (opcionais)

- **Uso no receipt:** com `usage.adapter: transcript-jsonl` em `.nano/project.yml`, o hook Stop do Claude Code grava onde está o transcript da sessão e o `receipt` soma tokens, turnos e custo sem `--usage-from`. Só vale transcript da sessão atual dentro de `~/.claude/projects` (ou `CLAUDE_CONFIG_DIR`). Só números, ids de modelo e a proveniência entram no receipt.
- **Assinatura (decisão humana, desligada por padrão):** sem assinatura, um receipt é um arquivo que qualquer agente com acesso ao repositório consegue forjar; o `doctor` avisa e mostra os passos.
  1. `ssh-keygen -t ed25519 -f ~/.ssh/nano_receipt` (sem passphrase ou com `ssh-agent`).
  2. Em `.nano/policies/allowed_signers`, a linha `<email> namespaces="nano-receipt" <conteúdo de ~/.ssh/nano_receipt.pub>`.
  3. Em `.nano/project.yml`:
     ```yaml
     receipt:
       sign: ssh
       key: ~/.ssh/nano_receipt
       require_signature: true
     ```
  4. Gere um receipt novo e confira com `nanoctl receipt verify`.

## Licença

**Apache-2.0** — uso, modificação e distribuição livres, inclusive comerciais, preservando os avisos da licença. Ver [`LICENSE`](LICENSE) e [`NOTICE`](NOTICE).

---

<h2 id="enterprise">🚀 Enterprise</h2>

A Community é o core inteiro para quem desenvolve e para o repositório. O **Enterprise** acrescenta a **visão da empresa** — o que só faz sentido acima de um repositório — instalado por cima da Community, sem fork:

- **Dados agregados:** vários repositórios e times num só lugar, via telemetria hospedada pela Nano AI e API de consulta multi-tenant. A Community não envia nada.
- **Times:** squads, papéis especializados, **policies organizacionais**, packs avançados por stack (Next.js, NestJS, Spring, .NET, Go, Rust, monorepos, segurança e compliance…) e overrides em escala.
- **Aprendizado e evolução:** memória organizacional entre repositórios, skills da empresa, maturidade por time ao longo do tempo.
- **Velocidade de entrega:** lead time, cycle time, vazão, custo por tarefa aceita por time e por modelo.
- **Ranking de times, nunca de pessoas:** times, squads, repositórios, modelos e tipos de tarefa.
- **Serviço:** onboarding, **treinamento**, **suporte/SLA**, atualizações privadas e assinadas e opção air-gapped.

**Fale com a gente:** [nanoai.com.br](https://nanoai.com.br) · **[Conhecer o Enterprise →](https://nanoai.com.br)**
