# Contrato de UI — engine eficiente

UI = saída humana da CLI.

## Telas

- `nanoctl inspect --resources`: bloco "Capacidade" com núcleos, memória livre/reserva, CPU ocupada, sessões de agente ativas, vagas ocupadas e as três recomendações com motivo (inclusive qual teto valeu: máquina, humano ou provedor) e, com modelo local, a sugestão de paralelismo dele.
- `nanoctl graph impact <arquivo>`: árvore curta de dependentes (até a profundidade) + lista de testes alcançados.
- `nanoctl memory build`: contagem de entradas novas, atualizadas e expiradas + caminho do índice.

## Estados e componentes

- Comando pesado em fila: linha de progresso `aguardando vaga (2/2 ocupadas: test@projeto-a 40 s)`, atualizada a cada 5 s.
- `check --affected`: cabeçalho `modo: afetados (7 de 44 testes)` ou `modo: completo (motivo: lockfile alterado)`.
- Vagas degradadas: aviso único `semáforo indisponível: <motivo>; executando sem fila`.

## Validações e UX

- Mensagens em pt-BR; `--json` imprime o payload da tool.
- Nenhuma mensagem nova exige interação (CLI segue não interativa).
