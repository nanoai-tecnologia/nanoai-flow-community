# Spec: economia-tokens-emit-contrato

## Objetivo

Reduzir o custo de tokens de **tudo que o kernel emite ao agente** — o "front/design" do Nano Flow — sem baixar o DoD. Superfícies: `rules.md` propagado (CLAUDE/AGENTS/copilot/cursor), saída das tools MCP (`nano_inspect`, `nano_plan`, `nano_start`, `nano_check`, `nano_accept`, `nano_receipt`), protocolo DoR/board emitido, receipts. Esse token é gasto em **toda tarefa, por todo agente, em todo IDE** — é o alvo de maior alavancagem.

## Escopo

Levers priorizados por esforço × retorno (detalhe em `requirements.md`):

1. **Protocolo estruturado.** Protocolo DoR/board emitido por `nano_start`/`nano_accept` deixa de ser prosa narrativa e passa a passos estruturados (lista/JSON). Base: Schema-contracted prompts (−30% output) + saída mínima (EfficientSkill).
2. **rules.md = ponteiro, não narração.** As seções de `rules.md` que narram o fluxo SDD passo a passo duplicam o que as tools já emitem on-demand. Vira referência curta. Corta duplicação em 4+ arquivos emitidos × todo cold-start.
3. **Emit com prefixo estável.** Campo volátil (`commit`, timestamp, ids) vai para o fim do payload / placeholder, mantendo o prefixo byte-estável para o cache do agente. Base: TokenPilot prefix stabilization (cache hit 38,7%→79,2%).
4. **`detail:concise` como default forte.** `full`/`deep` só sob pedido explícito; documentar o caminho mínimo para `tier:trivial`.
5. **Observation reduction.** Saídas grandes (`graph` map/symbols/callers) truncam com tool de fallback que recarrega sob demanda, em vez de despejar tudo.
6. **Correção de drift (tech debt junto).** `rules.md` linhas ~20–30 citam `nano_create_spec`, `nano_list_commands`, `nano_run_command`, `nano_generate_receipt`, `nano_inspect_project` — nomes que **não existem**; as tools reais são `nano_plan`, `nano_check`, `nano_receipt`, `nano_inspect`. Corrigir junto evita o agente gastar turno procurando tool inexistente.
7. **Aderência ao Design System.** Quando existe um Design System no projeto (tokens de design, biblioteca de componentes, guia de estilo), o contrato emitido instrui o agente de frontend a **detectar e seguir o DS** em vez de inventar estilo/componente. Dupla razão: correção (consistência visual, menos retrabalho) **e** economia de token — o DS é estado estável, então entra como **ponteiro** (referência ao arquivo de tokens/componentes), não re-descrito inline a cada tarefa (offload do estável; reuso > reinvenção, UIFORMER/EfficientSkill).

## Não-escopo

- Reescrever o núcleo do engine (está em pacote global; mudanças de template de emit entram por `.nano/model/` + `nanoctl emit`).
- Compressão de KV-cache / eviction a nível de modelo (H2O, StreamingLLM) — arquitetural, fora do contrato.
- Minificação agressiva de código-fonte (dedent, remove-imports) — alto custo de acurácia, não aplicável ao emit do contrato.

## Contexto

Fonte: 10 PDFs sobre economia de tokens em interface/contexto de agentes (UIFORMER, CORE, AXIS, Minification/Tese TU Wien, TokenOps, TokenPilot, Search-Based, Multi-Agent, EfficientSkill, Survey of Context Engineering). Extraídos com `pdftotext` e minerados por método/resultado.

Princípio transversal dos 10: **serialização > conteúdo** (mesma info enxuta = −45 a −55% token), **offload do estável**, **prefixo estável = cache**, **saída estruturada e mínima**, **orçamento explícito**, **sempre com gate de acurácia** (minificação deu −42% token mas −12 pontos de resolução; EfficientSkill só aceita corte se acurácia ≥ 0,90× baseline).

Estado atual do nano-flow: já enxuto no núcleo (`rules.md` 30 linhas; `nano_inspect overview` ~250 tok JSON). O ganho real está no **protocolo em prosa** e na **duplicação rules×tools**, não em reescrever tudo.

Liga com: blueprint 2026 (contexto ≤100 linhas) e corpus `harness-research-2026` (alavancas para 1.9.4).
