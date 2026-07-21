# Spec: contexto-executavel-portatil

## Objetivo

Transformar o contexto AI-first do projeto em um contrato executável e portátil entre hosts, sem duplicar a fonte de verdade nem depender de um modelo específico.

## Escopo

- Skills canônicas em `.nano/model/skills/<nome>/`, compatíveis com o padrão Agent Skills.
- Emissão completa para `.agents/skills/` e compatibilidade com `.claude/skills/`.
- Contexto hierárquico para sub-stacks em `AGENTS.md` e `CLAUDE.md`.
- Contrato de ExecPlan para mudanças complexas e arquivo vivo por spec.
- Hooks Codex create-only reutilizando os gates determinísticos existentes.
- Contrato umbrella para coordenação de agentes/devs em worktrees paralelas, com garantias e limites explícitos.
- Doctor, testes e documentação da nova estrutura gerada.

## Não-escopo

- Executar LLM dentro do kernel.
- Introduzir swarm, mesh ou orquestração autônoma de subagentes.
- Sobrescrever skills, hooks ou instruções customizadas pelo projeto.
- Alterar a regra de merge/deploy humano.
- Tratar worktree como sandbox de processo, container, porta, banco ou credencial.

## Contexto

O kernel já emite regras para sete hosts e skills para Claude Code, mas o conteúdo reutilizável ainda fica preso a um diretório proprietário e perde recursos auxiliares. O padrão Agent Skills define `SKILL.md` mais `scripts/`, `references/` e `assets/`; Codex descobre skills de repositório em `.agents/skills`, instruções hierárquicas em `AGENTS.md` e hooks em `.codex/hooks.json`. Para trabalho longo, ExecPlans vivos permitem retomar a implementação apenas pelo plano.
