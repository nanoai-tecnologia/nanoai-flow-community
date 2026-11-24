# Contrato de UI — harness de ponta

UI = saída humana da CLI.

## Telas

- `nanoctl receipt stats`: primeira linha é o custo faturado por tarefa aceita (mediana · p90), depois autonomia (idas ao humano, tempo sem intervenção) e só então tokens por tipo. Aviso de amostra pequena em destaque.
- `nanoctl check --issue <id>`: bloco "Integridade" quando `oracle:snapshot` acusa, listando arquivo e tipo de mudança.
- `nanoctl accept`: motivo explícito quando a prova é de estado antigo (`a árvore mudou depois do último check completo`).

## Estados e componentes

- Aviso de orçamento: linha `⚠ orçamento 70%: tokens 70.000/100.000 (faixa standard)`.
- Falha `infra`: prefixo `[infra]` na linha da falha, para não confundir com erro de código.

## Validações e UX

- Mensagens em pt-BR; `--json` imprime o payload da tool.
- Nenhuma mensagem nova exige interação.
