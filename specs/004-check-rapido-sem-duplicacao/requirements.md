# Requisitos — check rápido sem duplicação

## Funcionais

- RF-1: Em uma invocação de `runCheck`, cada comando folha do catálogo executa no máximo uma vez; gates posteriores reaproveitam o resultado (inclusive falha) e marcam `reused: true`.
- RF-2: Dois filhos concorrentes que resolvem para o mesmo comando compartilham uma única execução.
- RF-3: Policy `reuse_check_results: {enabled: false}` restaura a re-execução em cada gate.
- RF-4: `catalogYaml` emite `check` com `parallel: true` compondo `lint`, `typecheck`, `coverage`, `build`.
- RF-5: Resultado composto traz `failed` com os nomes de todas as etapas que falharam; `commands:check` os lista na mensagem.
- RF-6: `stack-defs` aceita `hints`; `catalogYaml` os emite como comentário YAML; o pack `python` sugere `pytest -n auto` (pytest-xdist) e tem gate `coverage: pytest --cov --cov-fail-under=80`. Packs de framework (Professional, `.nano/stacks.json`) usam o mesmo campo.
- RF-7: `doctorScore` devolve `advisories` sem alterar `score`/`missing`; `assess` os inclui com severidade `low`.
- RF-8: Advisory `check-duplicate-suite` quando o `check` achatado contém a mesma folha 2×, o mesmo shell command 2×, ou `test` junto de `coverage` (no check ou via gate `min_coverage`).
- RF-9: Advisory `check-serial` quando o `check` não é `parallel` e tem ≥3 filhos diretos.

## Não funcionais

- RNF-1: Compatível: catálogo sem `parallel` segue serial e para no 1º erro; `runCommand(root, name)` sem memo não muda.
- RNF-2: Timeout por filho preservado (cada folha usa seu `timeout_seconds`); comando que estoura o timeout não é re-executado.
- RNF-3: Progresso por etapa legível: reuso aparece como `↺ nome (reaproveitado)`.
- RNF-4: Limites do gate do próprio kernel respeitados (função ≤20 linhas, arquivo ≤220).

## Regras de negócio

- Filhos paralelos não podem compartilhar recurso mutável (banco, porta, diretório de saída). Integração com estado fica serial ou em filho composto próprio.
- `pytest -n auto` exige testes independentes de ordem; por isso é sugestão (hint), não default.
