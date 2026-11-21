---
name: nano-project-workflow
description: Opera mudanças de código pelo fluxo SDD do Nano Flow. Use ao implementar, corrigir ou revisar trabalho rastreado por issue neste repositório.
---

# Fluxo do projeto

1. Inspecione o projeto e consulte o catálogo; não invente comandos.
2. Vincule a mudança a spec e issue com critérios verificáveis.
3. Para trabalho complexo, mantenha o ExecPlan da spec conforme `.agent/PLANS.md`.
4. Rode `nano_start` antes de escrever código.
5. Em trabalho paralelo, use uma issue, branch e worktree por responsabilidade.
6. Implemente dentro do escopo do papel e valide com `nano_check`; siga `next` e o `fix` de cada falha.
7. Rode `nano_accept` e `nano_receipt` antes de concluir.

Worktree separa checkout, índice e HEAD. Não isola portas, bancos, containers, credenciais, refs Git ou conflitos futuros de merge.
