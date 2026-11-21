# Contrato de UI — harness econômico para modelos pequenos

UI = saída humana da CLI. Envelope MCP é para máquina (ver `api-contract.md`).

## Telas

- `nanoctl receipt stats`: tabela por faixa e por modelo — tarefas aceitas, custo médio/mediano, tokens médios, turnos médios, taxa de cache. Rodapé com período e quantos receipts ficaram sem `usage`.
- `nanoctl start`, `check`, `accept`: ao final, linha `Próximo: <cli>  — <why>` derivada de `next`.

## Estados e componentes

- Sem adapter de uso: `stats` mostra como ativar (`usage.adapter` em `project.yml`).
- Sem `pricing.yml`: colunas de custo mostram `—` e nota "declare preços em .nano/pricing.yml".
- `tier-underdeclared`: mensagem com faixa declarada, faixa mínima, arquivos/linhas medidos e paths sensíveis tocados.

## Validações e UX

- Saída humana continua legível (sem compactar); `--json` imprime o mesmo payload da tool MCP.
- Mensagens em pt-BR; identificadores (`tier`, `next`, nomes de gap) estáveis.
