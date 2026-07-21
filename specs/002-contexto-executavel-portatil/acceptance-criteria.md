# Critérios de aceite — contexto-executavel-portatil

- [x] AC-1: init/emit materializam skills estruturadas em `.agents/skills` e `.claude/skills`; sync propaga a fonte canônica.
- [x] AC-2: `scripts/`, `references/` e `assets/` de skills são preservados e confinados à raiz.
- [x] AC-3: skills planas legadas continuam funcionando.
- [x] AC-4: sub-stacks recebem `AGENTS.md` e `CLAUDE.md` locais sem clobber indevido.
- [x] AC-5: novas specs incluem `execution-plan.md` e projetos incluem `.agent/PLANS.md`.
- [x] AC-6: `.codex/hooks.json` é emitido create-only e usa os gates existentes.
- [x] AC-7: Doctor, testes e documentação provam a estrutura nova.
- [x] AC-8: `nano_run_check` passa e receipt portátil é gerado.
- [x] AC-9: o contrato umbrella prova worktree/índice/HEAD separados e documenta refs, hooks e recursos externos compartilhados.
- [x] AC-10: worktrees criadas pelo kernel ficam bloqueadas contra prune acidental e retornam garantias/limites explícitos.
