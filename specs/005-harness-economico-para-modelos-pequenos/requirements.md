# Requisitos — harness econômico para modelos pequenos

## Funcionais

### Alavanca 1 — `next` estruturado + saída compacta

- **RF-01** O servidor MCP serializa resultados de tool em JSON compacto (sem indentação nem espaços supérfluos).
- **RF-02** `nano_start`, `nano_run_check`, `nano_accept`, `nano_generate_receipt` e `nano_doctor` devolvem `next`: lista ordenada (0..3 itens) de `{ tool, args, cli, why }`, calculada só a partir do estado do projeto e do resultado da própria tool.
- **RF-02a** Com `require_verification_proof` ligado, `nano_run_check` verde sem comandos do projeto (`skipProjectCommands`) devolve como `next` o check completo (`skipProjectCommands: false`), e só depois `nano_accept`. O critério é o mesmo de `verificationProof` (`src/core/verification.js`); `next.js` não cria outro.
- **RF-02b** O `next` do `nano_doctor` ordena as correções por severidade e inclui as lacunas de `capability:oracle` (`src/core/oracle.js`).
- **RF-03** `next` vazio significa "nada a fazer pelo contrato" (tarefa concluída ou bloqueio que exige humano). Bloqueio humano vem com `why` explícito e `tool: null`.
- **RF-04** `nano_run_check`, `nano_doctor` e `nano_overview` aceitam `detail: "concise" | "full"`; padrão `concise`. `concise` traz status, falhas e gaps acionáveis; omite itens aprovados e textos longos (substituídos por contagem).
- **RF-05** `detail: "full"` reproduz o conteúdo integral atual (sem perda de informação vs 1.5.0).
- **RF-06** O protocolo em prosa de `nano_start` continua disponível, mas apenas em `detail: "full"`; em `concise` o fluxo é dirigido por `next`.

### Alavanca 2 — custo por tarefa aceita

- **RF-07** O receipt ganha bloco opcional `usage` (schema 1.1): `source`, `models[]`, `turns`, `toolCalls`, `attempts`, `tokens { input, output, cacheRead, cacheWrite }`, `cost { currency, amount } | null`, `issue`, `tier`.
- **RF-08** Adapters de uso são opt-in e declarados em `.nano/project.yml` (`usage.adapter`). Adapters iniciais:
  - `file`: lê `.nano/usage.json` no formato neutro do RF-07 (qualquer host/agente pode produzir);
  - `transcript-jsonl`: lê o transcript JSONL indicado pelo host (caminho recebido no stdin do hook Stop ou por `--usage-from <path>`), somando os campos de uso por mensagem do assistente.
- **RF-09** Sem adapter configurado, `usage` = `null` com `usageReason` explicando como ativar. O receipt nunca falha por falta de uso.
- **RF-10** Custo só é calculado se `.nano/pricing.yml` declarar o modelo (preço por 1M tokens para input, output, cacheRead, cacheWrite e moeda). Modelo sem preço: `cost: null` e aviso em `usageWarnings`.
- **RF-11** `nanoctl receipt stats` e `nano_generate_receipt { stats: true }` agregam receipts: por issue aceita, por faixa e por modelo — **mediana e p90** de custo, tokens, turnos e tentativas (nunca média: o mesmo trabalho varia até 30×); taxa de cache (`cacheRead / (input + cacheRead)`).
- **RF-12** "Tarefa aceita" = issue com `accept` passado; o custo da tarefa é a soma de **todas** as tentativas associadas à issue desde o `start`, inclusive as que falharam e as candidatas descartadas pelo best-of-N, e o receipt registra o número de tentativas.
- **RF-13** `usage` e `receipt stats` são locais: nenhum dado de uso sai da máquina (ADR 0006 §1 e ADR 0008 §3 do umbrella; `tests/network-egress.test.js` continua verde). As métricas agregadas (`eng.cost_per_accepted_task`, `eng.tokens_per_accepted_task`, `eng.turns_per_accepted_task`, `eng.cache_hit_rate`, dimensões `model` e `tier`) são visão Enterprise e entram no catálogo do umbrella (`docs/nanoai-flow-metrics.md`), fora desta spec.

### Alavanca 3 — cerimônia proporcional

- **RF-14** Issue declara `tier: trivial | standard | complex` (campo no trace-input/work item ou label `tier:<faixa>`). Ausente = `standard`.
- **RF-15** `.nano/policies/ceremony.yml` define, por faixa, os passos exigidos e os limites verificáveis. Defaults:
  - `trivial`: check + receipt; ≤ 3 arquivos, ≤ 60 linhas alteradas, nenhum path sensível;
  - `standard`: start + check + accept + receipt; ≤ 15 arquivos, ≤ 600 linhas;
  - `complex`: spec + ExecPlan + start + check + accept + receipt; sem limite; ADR quando houver decisão técnica.
- **RF-16** Paths sensíveis padrão: `contracts/**`, `schemas/**`, migrations, `.nano/policies/**`, `.nano/permissions.yml`, arquivos tocados pelas policies de segurança. Configuráveis.
- **RF-17** `accept` mede o diff da issue (git, base → HEAD) e reprova com gap `tier-underdeclared` se exceder o limite da faixa ou tocar path sensível em faixa que não permite. O gap indica a faixa mínima correta.
- **RF-18** `nano_start` devolve `tier` efetivo e `next` coerente com a faixa (ex.: `trivial` não exige spec nem card movido).
- **RF-19** O stop-gate continua igual em qualquer faixa: check vermelho bloqueia, e um Stop já bloqueado (`stop_hook_active`) é liberado para não travar o host em loop.
- **RF-20** Faixa não relaxa o gate de verificação: com `require_verification_proof` ligado, `trivial` também precisa do receipt verde do check completo no commit atual.

### Alavanca 1 (emenda) — correção, orçamento e escalonamento

- **RF-21** Todo gate reprovado devolve `fix`: 1 a 3 linhas acionáveis, começando por arquivo e regra, sem log cru. O `next` de uma falha carrega o `fix` do primeiro gate reprovado.
- **RF-22** `ceremony.yml` declara orçamento por faixa (`budget: { turns, tokens }`); com `usage` disponível e orçamento estourado, `next` = `[{ tool: null, why: "orçamento da faixa esgotado; pedir decisão humana" }]`. Sem `usage`, o orçamento não é avaliado e o motivo aparece em `usageReason`.
- **RF-23** Depois de K falhas seguidas do mesmo gate na mesma issue (`escalate_after`, padrão 3), `next` inclui dica neutra de escalonamento: "escalar para modelo de nível superior" ou "pedir plano curto a um modelo conselheiro". Nenhum nome de modelo ou fornecedor no core.
- **RF-24** Cap de rodadas de CI por tarefa (`ci_rounds`, padrão 2): estourado, `next` pede humano em vez de nova rodada.

### Alavanca 4 — oráculo à prova de trapaça

- **RF-25** Gate `oracle:tamper` compara o diff da issue (base → HEAD) e reprova quando: apaga arquivo de teste ou esvazia caso de teste; adiciona `skip`/`only`/`xfail`/`todo` (ou equivalente por stack); baixa `min_coverage` ou outro threshold de policy; edita `.nano/policies/**` ou `.nano/permissions.yml`; troca o `command` de `test`/`coverage`/`check` em `.nano/commands.yml`.
- **RF-26** Override humano registrado (`nano_log_override` com a issue e o achado) libera o achado específico; o agente não consegue liberar sozinho.
- **RF-27** `oracle:tamper` roda no `check` e no `accept`, em qualquer faixa, e alimenta `capability:oracle`.
- **RF-28** `ceremony.yml` declara `best_of_n` por faixa (padrão `trivial: 1`, `standard: 1`, `complex: 3`); com N > 1, o `next` do `start` sugere gerar N candidatos e chamar `nano_rank_candidates`, aceitando o primeiro que passa.

### Consolidação de tools

- **RF-29** A superfície MCP converge para ~8 tools de alto nível (ex.: inspecionar, planejar, iniciar, verificar, aceitar, recibo, consultar, configurar), com argumentos em enum curto; as tools atuais viram ações dessas, com alias por uma versão minor.
- **RF-30** Sem gramática forçada: os schemas usam `enum` e campos opcionais, nunca decodificação restrita obrigatória.

## Não funcionais

- **RNF-01 Zero-token:** nada nesta spec chama LLM.
- **RNF-02 Neutralidade:** nenhum host, fornecedor ou preço embutido no core; `transcript-jsonl` lê campos genéricos configuráveis (mapeamento de chaves em `project.yml`), com defaults documentados.
- **RNF-03 Privacidade:** adapters extraem apenas números e id de modelo; nunca copiam conteúdo de mensagem, código ou caminho absoluto para o receipt.
- **RNF-04 Compatibilidade:** receipt 1.1 é aditivo; consumidores de 1.0 continuam válidos. Clientes que leem o JSON indentado continuam funcionando (JSON compacto é JSON válido).
- **RNF-05 Custo de contexto fixo:** o texto adicional em `rules.md`/skill emitidos fica ≤ 400 caracteres.
- **RNF-06 Desempenho:** `receipt stats` sobre 1.000 receipts em < 2 s; adapter de transcript em < 500 ms para transcript de 10 MB (leitura em streaming).
- **RNF-07 Zero dependência nova** no engine.
- **RNF-08 Paridade CLI+MCP** mantida (teste `parity` cobre os novos parâmetros).

## Regras de negócio

- `next` nunca sugere ação proibida por `.nano/permissions.yml` nem merge/deploy em produção.
- Faixa só pode ser **rebaixada** por humano (override registrado via `nano_log_override`); o agente pode subir a faixa livremente.
- Custo é informativo: nunca bloqueia gate nesta spec.
