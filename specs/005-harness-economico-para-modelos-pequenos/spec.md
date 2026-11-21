# Spec: harness econômico para modelos pequenos

## Objetivo

Tornar o Nano Flow o harness de referência para agentes de código: **fácil de adotar, econômico em tokens, preciso nos gates e capaz de fazer um modelo pequeno entregar como um grande**. Esta spec ataca as quatro alavancas de maior retorno por esforço:

1. **Próximo passo estruturado + saída compacta** — o Nano Engine planeja de forma determinística; o modelo só executa.
2. **Custo por tarefa aceita** — o receipt passa a provar quanto custou (tokens, turnos, modelo) entregar uma tarefa que passou no `accept`.
3. **Cerimônia proporcional** — faixas `trivial | standard | complex`; tarefa pequena não paga o ritual SDD completo.
4. **Oráculo à prova de trapaça** — o engine reprova diff que afrouxa o próprio oráculo (apaga teste, adiciona `skip`, baixa threshold) e o `next` sugere best-of-N com o `rank` que a Community já tem.

A tese continua: engine zero-token, agnóstico, gates determinísticos, receipt como prova. O que muda é **quanto o agente gasta para seguir o contrato** e **a capacidade de provar o ganho com número**.

Origem: escrita na linha `jeanstayne/nano-flow` (1.3.0) e trazida para a Community pela ADR 0008 §7 do umbrella `nanoai-flow`, ajustada ao que a Community 1.5.0 já tem (ver "O que já existe" e o ExecPlan).

## Norte (como saberemos que somos "de ponta")

| Dimensão | Métrica | Meta desta spec |
|---|---|---|
| Economia | bytes por resposta MCP (doctor, overview, check) | −25% ou mais vs baseline Community 1.5.0 |
| Economia | turnos/tokens por tarefa aceita | mensurável em 100% dos receipts com adapter ativo |
| Precisão | chamadas fora de ordem do fluxo (start→check→accept→receipt) | 0 quando o agente segue `next` |
| Adoção | passos obrigatórios para uma tarefa `trivial` | 2 (check + receipt), vs ~10 hoje |
| Qualidade | gates reprovam subdeclaração de faixa | 100% dos casos fora do limite da faixa |
| Neutralidade | fornecedor embutido no core | 0 (adapters opt-in) |
| Precisão | diff que afrouxa o oráculo aceito sem override humano | 0 |
| Economia | custo por tarefa aceita | soma de todas as tentativas; mediana e p90 por modelo |
| Economia | tools na `tools/list` | ~8 de alto nível, com argumentos em enum curto |

## Escopo

1. **Envelope de resposta MCP compacto** (sem indentação) e campo `next` determinístico nas tools de fluxo: `nano_start`, `nano_run_check`, `nano_accept`, `nano_generate_receipt`, `nano_doctor`.
2. **Parâmetro `detail: "concise" | "full"`** em `nano_run_check`, `nano_doctor` e `nano_overview`; padrão `concise`.
3. **Bloco `usage` no receipt** (schema 1.1, aditivo): tokens, turnos, chamadas de tool, modelos, custo opcional — alimentado por **adapters de uso opt-in** (transcript do host ou arquivo neutro `.nano/usage.json`).
4. **Tabela de preços declarada pelo projeto** (`.nano/pricing.yml`, opcional). Sem ela, o receipt registra tokens e não inventa custo.
5. **Estatística agregada local** `receipt stats`: custo, tokens e turnos por tarefa aceita, por faixa e por modelo — paridade CLI (`nanoctl receipt stats`) e MCP (`nano_generate_receipt { stats: true }`), **sem tool nova**. É o "dado do repositório" da Community (ADR 0008 §2): lido e mostrado na máquina, nada é enviado (ADR 0008 §3).
6. **Faixas de cerimônia** declaradas na issue (`tier`) e regidas por `.nano/policies/ceremony.yml`: passos exigidos por faixa e limites verificáveis (arquivos, linhas, paths sensíveis).
7. **Verificação anti-subdeclaração** no `accept`: diff acima do limite da faixa ou tocando path sensível reprova com gap `tier-underdeclared`.
8. **`next` coerente com o gate de verificação**: com `require_verification_proof` ligado, um `check` verde só com `--skip-project-commands` não leva ao `accept`; o `next` pede o check completo que gera a prova.
9. **Atualização de `rules.md`/skill emitidos** para ensinar `next` e faixas em poucas linhas (sem aumentar o contexto fixo).
10. **`next` com correção, orçamento e escalonamento**: `fix` acionável em toda falha de gate (1–3 linhas, sem log cru), orçamento de turnos/tokens por faixa (estourou, parar e pedir humano), dica neutra de escalonamento depois de K falhas do mesmo gate e cap de rodadas de CI por tarefa (padrão 2).
11. **Gate anti-trapaça `oracle:tamper`**: reprova, sem override humano registrado, diff que apaga ou esvazia teste, adiciona `skip`/`only`/`xfail`, baixa threshold de coverage, edita `.nano/policies/**` ou `.nano/permissions.yml`, ou troca o comando de teste do catálogo.
12. **Best-of-N no `next`**: com N por faixa (`ceremony.yml`), o `next` sugere "N tentativas, aceite a primeira que passa no gate" via `nano_rank_candidates`.
13. **Consolidação de tools**: de dezenas para ~8 tools de alto nível, com argumentos em enum curto e `detail: concise|full`; sem gramática forçada.

## O que já existe na Community e esta spec não refaz

- **Gate de verificação** (`src/core/verification.js`, policy `require_verification_proof`): o receipt já grava `projectCommandsRun` e `headSha`, e a conclusão exige receipt verde do check completo no commit atual. Esta spec só faz o `next` respeitar esse gate e mantém os dois campos no receipt 1.1.
- **Check paralelo com reuso** (spec 004, ADR 0007 do umbrella): cada comando do catálogo roda no máximo uma vez por invocação. O `next` nunca sugere repetir um gate já executado na mesma invocação.
- **Força do oráculo** (`src/core/oracle.js`, `capability:oracle`): o `next` do `nano_doctor` inclui as lacunas do oráculo entre as correções de maior severidade; não há métrica nova de oráculo aqui.
- **`rank` de candidatos** (`nano_rank_candidates`): é o mecanismo do best-of-N do item 12; esta spec só faz o `next` sugeri-lo com N por faixa. O custo de todas as tentativas entra no custo da tarefa aceita.
- **stop-gate com `stop_hook_active`**: portado da linha `nano-flow` antes desta spec (ADR 0008 §7 item 1). O RF-19 só registra que nada muda nele.

## Não-escopo (fases seguintes do norte)

- Decodificação forçada por schema/gramática rígida: em modelo muito pequeno custa acerto (blueprint §2, "Constraint Tax"); a consolidação usa enum curto, não gramática.
- Juiz LLM como gate: enganável e não determinístico; best-of-N filtra só por execução (`rank`).
- Refazer o `bench` com sessões limpas, checagens determinísticas e juiz independente (fase 2).
- Ciclo de aprendizado: falha recorrente vira policy/skill (fase 3; a memória do repositório entra na spec 006).
- Roteamento de modelo por faixa/histórico (fase 3; depende do dado desta spec).
- Métricas agregadas de vários repositórios e envio de `usage` para fora da máquina: visão Enterprise (ADR 0008 §4), não Community.
- Tornar `nano_overview` read-only por padrão (follow-up pequeno, ver Descobertas no ExecPlan).
- Mudar a saída humana da CLI (continua legível; só o envelope MCP compacta).

## Contexto

Medição no baseline Community 1.5.0 em 2026-11-21 (caracteres; tokens ≈ caracteres/3,2):

- `tools/list` da edição Community: 17 tools, 6.166 caracteres. Com o overlay: 42 tools, 13.620 caracteres.
- Respostas MCP com `JSON.stringify(data, null, 2)` em `src/core/mcp.js`: `nano_doctor` 822 vs 535 compacto (−35%); `nano_overview` 2.954 vs 2.189 (−26%); `nano_list_commands` 1.328 vs 1.091 (−18%).
- `nano_start` devolve protocolo em prosa; nenhuma tool devolve próximo passo legível por máquina.
- Receipt (`schemas/receipt.schema.json`, `schemaVersion` 1.0) tem `projectCommandsRun`, `headSha`, `role` e o resumo de `doctor`/`oracle`/`trace`/`accept`, mas não tem token, custo, modelo nem turnos — impossível provar "modelo pequeno + Nano Flow ≈ modelo grande".
- Fluxo padrão tem ~10 passos para qualquer tamanho de tarefa.

Princípios mantidos: zero-token (engine nunca chama LLM), agnóstico (ADR 0001/0003 do umbrella), receipt portátil (sem path absoluto), paridade CLI+MCP, Community sem saída de rede (ADR 0006 §1 e ADR 0008 §3 do umbrella).

## Questões abertas e decisões de escopo

- **Repo de destino:** `nanoai-flow-community`, core canônico (ADR 0008 §7 do umbrella, que revisou a decisão anterior de implementar na linha `nano-flow`).
- **ADR:** ADR 0010 do umbrella `nanoai-flow` (`docs/adr/0010-receipt-1-1-com-usage-next-estruturado-e-faixas-de-cerimonia.md`) registra receipt 1.1, adapters de uso, `next` e faixas de cerimônia.
- **Oferta:** `usage`, `receipt stats`, `next` e faixas são Community (ADR 0008 §2). O `CAPABILITY_OFFERING` precisa refletir isso (pendência 3 da ADR 0008) antes do release.

## Critérios de aceite

Ver `acceptance-criteria.md`.
