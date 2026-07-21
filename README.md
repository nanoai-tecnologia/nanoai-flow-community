# Nano AI Code — Community

Edição **gratuita** e **open-core** do Nano AI Code: uma camada instalável de metodologia, skills, instruções, hooks, policies, gates, contratos, receipts e configuração de agentes. **Não é um sistema web.**

> Estado: **scaffold** (Fase 0/1 do plano de migração). O código-fonte real ainda vive no kernel `nano-flow`. A migração para cá (Fase 2) será incremental, mantendo a suíte verde e sem enfraquecer nenhum guardrail. Ver `nano-flow/docs/community-professional-audit/10-migration-plan.md`.

## O que entra aqui (SHARED_CORE + COMMUNITY)

Estrutura-alvo (a ser populada na migração):

```
nanoai-flow-community
├── bin/                    # CLI nanoctl (SHARED_CORE)
├── src/
│   ├── cli/                # dispatcher + parser
│   └── core/               # kernel determinístico (config/policy/commands/runner/checks, init/emit/sync, gates, MCP)
├── .nano/model/            # fonte única: rules.md + skills essenciais (nano-project-workflow)
├── contracts/              # contratos públicos
├── schemas/                # schemas distribuídos
├── examples/               # projetos demonstrativos
├── docs/                   # documentação e guias
└── tests/                  # suíte
```

## Funcionalidades (todas gratuitas)

- Instalação local (`nanoctl init`), detecção de stack, `doctor` (maturidade).
- SDD: spec, ADR, work-item, milestone, worktree.
- Gates fundamentais: tamanho de arquivo/função, secret-scan, prompt-injection, debug, contracts, spec-link, branch, coverage.
- Guardrails: aceite no-bypass, hooks (Stop/PreToolUse, pre-commit/pre-push), block `no-verify`, proteção de guardrails.
- Receipts locais (evidência portátil), MCP `nano-flow` + file-ops sandboxed.
- Integração básica com agentes (Claude Code, Codex, Cursor, Copilot, Windsurf, Zed, JetBrains).

## O que NÃO entra (fica no Professional)

Telemetria centralizada, PostgreSQL analítico, Metabase, relatórios executivos, policies organizacionais/gates avançados, gestão multi-squad, atualização privada assinada, auditoria avançada, suporte. Ver `nanoai-flow-professional`.

## Licença

A definir no lançamento (candidatas: MIT/Apache-2.0). Ver `nano-flow/docs/community-professional-audit/11-open-questions.md`. Enquanto privado, não redistribuir.
