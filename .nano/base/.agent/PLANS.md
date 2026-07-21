# Planos de execução (ExecPlans)

Use um ExecPlan em mudanças complexas, longas, ambíguas ou com múltiplos marcos. A instância vive em `specs/NNN-slug/execution-plan.md`.

## Contrato

- O plano é autocontido: um novo executor consegue continuar apenas pelo checkout e pelo arquivo.
- O plano é vivo: atualize Progresso, Descobertas, Decisões e Resultado a cada parada relevante.
- Descreva propósito observável, arquivos/interfaces, sequência de marcos e validação esperada.
- Registre decisões e surpresas com evidência concreta.
- Entregue comportamento demonstrável, não apenas alterações de código.
- Não apague histórico útil; marque itens concluídos e explique mudanças de direção.
