# Plano de execução — harness econômico para modelos pequenos

> Documento vivo. Use em mudanças complexas ou longas e mantenha as seções atualizadas.

## Propósito

Depois desta mudança, um agente (inclusive com modelo pequeno) segue o contrato do Nano Flow encadeando `next` sem planejar o fluxo, gasta menos tokens por resposta, paga cerimônia proporcional ao tamanho da tarefa, e cada receipt prova quanto custou entregar a tarefa aceita. `nanoctl receipt stats` mostra custo/tokens/turnos por tarefa aceita, por faixa e por modelo, só na máquina de quem usa.

## Progresso

- [x] (2026-11-21) Análise de pilares + medição do baseline 1.3.0 na linha `nano-flow`.
- [x] (2026-11-21) Spec 005 escrita na linha `nano-flow` (spec, requisitos, contratos, aceite, DoD).
- [x] (2026-11-21) ADR 0008 do umbrella: Community é o core canônico; spec trazida para cá (ADR 0008 §7 item 2).
- [x] (2026-11-21) Ajuste ao que a Community já tem (ver "Removido da spec") e baseline remedido na Community 1.5.0.
- [x] (2026-11-21) ADR local 0007 da linha `nano-flow` renumerada como ADR 0010 do umbrella.
- [x] (2026-11-21) Work item + issues: substituídos por PRs empilhados, um por marco (#15, #16, #19, #21, #23 da Community), e pela issue de fechamento `FECH-1` do dogfood.
- [x] (2026-11-21) **Marco 1 — saída compacta + `next`** (PR `feat/005-m1-next-e-saida-compacta`): envelope compacto em `src/core/mcp.js`; `src/core/next.js` + `next-doctor.js` (tabela de transição pura); `src/core/flow.js` (camada de fluxo compartilhada por MCP e CLI: `next`, `fix`, `detail`); `src/core/fixes.js` (`fix` por gate); `src/core/concise.js`; `src/core/ceremony.js` (leitura da policy com defaults: `escalate_after`, `ci_rounds`, `budget`, `best_of_n`); `src/core/flow-state.js` (`.nano/state/flow.json`, não versionado: sequência de falhas e rodadas de CI por issue). CA-01..CA-06, CA-24..CA-28 (orçamento só com `usage`, que chega no Marco 3).
- Ordem de entrega revista (2026-11-21): M1 → M2 (faixas + `oracle:tamper` + best-of-N) → M3 (uso e custo) → M4 (formato do receipt, frente 5 da spec 006, que mexe em `receipt.js`) → M5 (consolidação de tools). Um PR empilhado por marco.
- [x] (2026-11-21) **Marco 2 — faixas de cerimônia + oráculo à prova de trapaça** (PR `feat/005-m2-faixas-e-oraculo`): `src/core/tier.js` (faixa declarada, efetiva, mínima pelo diff), `src/core/diff.js` (diff da tarefa: merge-base com a branch padrão → working tree, sem o bookkeeping do engine), `src/core/accept-tier.js` (`tier-underdeclared`, faixa `trivial` sem ritual de board), `src/core/tamper.js` (gate `oracle:tamper` no `check` e gap no `accept`), `ceremony.yml` no `init`/`sync`, `tier` no trace-input, label `tier:<faixa>` e work item, override humano por achado (`override add --issue --finding`). CA-14..CA-19, CA-30..CA-32.
- [x] (2026-11-21) **Marco 3 — uso e custo** (PR `feat/005-m3-usage-e-custo`): `src/core/usage.js` (adapters `file` e `transcript-jsonl` em streaming, chaves configuráveis em `project.yml`, deduplicação por id de mensagem, só números e id de modelo), `src/core/pricing.js` (`.nano/pricing.yml`, validação com caminho da chave), receipt 1.1 (`issue`, `tier`, `usage`, `usageReason`, `usageWarnings`; schema atualizado), `usage.attempts` (checks + candidatas do best-of-N da issue), `src/core/receipt-stats.js` (`receipt stats` / `{ stats: true }`: mediana e p90 por faixa e modelo, taxa de cache, sem média), orçamento por faixa avaliado no `next` quando há `usage`. CA-07..CA-13, CA-26, CA-29.
- [x] (2026-11-21) Oráculo à prova de trapaça entrou no Marco 2 (ver acima); o Marco 4 passou a ser o formato do receipt (frente 5 da spec 006).
- [x] (2026-11-21) **Marco 4 — formato do receipt** (frente 5 da spec 006, aqui porque mexe em `receipt.js`; PR `feat/005-m4-formato-do-receipt`): `src/core/receipt-format.js` (stdout/stderr às últimas 40 linhas com `omittedLines`, `decisions` → `agent-decisions.md`, linha JSONL compacta), `src/core/receipt-store.js` (`receipts.jsonl` lido em streaming junto com as pastas; `receipt.layout: jsonl | dir | both`, padrão `jsonl`; `receipt migrate` idempotente), `verificationProof` e `override stats` lendo o store. CA-18, CA-22..CA-24 e RF-29a da spec 006. Medição CA-22 neste repo: receipt em pasta 10.692 caracteres (summary + checks indentados + decisões) vs linha JSONL 945 (8,8%).
- [x] (2026-11-21) **Marco 5 — consolidação de tools** (PR `feat/005-m5-consolida-tools-mcp`): `src/core/mcp-surface.js` com 8 tools de alto nível (`nano_inspect`, `nano_plan`, `nano_start`, `nano_check`, `nano_accept`, `nano_receipt`, `nano_files`, `nano_setup`), argumento em enum curto (`target`/`action`), enum filtrado pela edição; as 42 tools antigas seguem chamáveis como alias por uma minor (`legacyToolList`); `next` aponta para a superfície nova. CA-33.
- [x] (2026-11-21) `rules.md`/skill emitidos falam a superfície nova e ensinam `next` e faixas: +305 caracteres nas regras, +~40 na skill (CA-22, teste mede). `CLAUDE.md`, `AGENTS.md` e `.github/copilot-instructions.md` deste repo atualizados com o mesmo texto.
- [x] (2026-11-21) Dogfood: dogfood `FECH-1` (2026-11-21): `start` → `check` completo → `accept` → `receipt` na branch `chore/fechamento-005-006`. O `accept` pegou dois erros reais da própria issue de fechamento (faixa subdeclarada e sem responsável); corrigidos, `accept` e `receipt` passaram e o `next` terminou vazio. `usage` sem adapter (ver DoD).

Ordem: Marco 1 → 2 → 4 → 3 → 5. Marco 2 usa `next`; Marco 4 usa as faixas (N por faixa) e reforça o oráculo antes de medir custo; Marco 3 usa `tier` nas agregações; Marco 5 muda a superfície e vem por último.

## Emendas do blueprint (2026-11-21)

Fonte: blueprint `docs/strategy/2026-11-blueprint-melhor-do-mercado.md` do umbrella `nanoai-flow` (branch `docs/blueprint-2026-melhor-do-mercado`), seções 2 e 3 (P1, P2, P3, P7).

- **P1 — oráculo à prova de trapaça:** nova alavanca 4, gate `oracle:tamper` (RF-25..RF-27) e best-of-N com N por faixa via `rank` (RF-28). Juiz LLM nunca é gate.
- **P2 — correção, orçamento e escalonamento:** `fix` em toda falha de gate (RF-21), orçamento por faixa (RF-22), dica neutra de escalonamento depois de K falhas (RF-23), cap de rodadas de CI padrão 2 (RF-24).
- **P7 — custo honesto:** custo por tarefa aceita soma todas as tentativas e registra `attempts`; `stats` reporta mediana e p90 por modelo, não média (RF-07, RF-11, RF-12).
- **P3 — superfície de tools:** consolidação saiu do não-escopo e virou Marco 5 (RF-29, RF-30), com enum curto e sem gramática forçada; gramática rígida foi para o não-escopo.

## Removido da spec (já existe na Community)

- **Prova de verificação no receipt:** `projectCommandsRun` e `headSha` já existem (gate de verificação). O receipt 1.1 só acrescenta `usage`, `usageReason`, `usageWarnings`, `issue` e `tier`; o `next` reaproveita `verificationProof` em vez de criar outro critério de "pronto".
- **Execução sem duplicação:** o reuso de resultados entre gates (spec 004) já garante que `coverage`/`audit`/`e2e` e o `accept` não rodam a suíte de novo. Nada a fazer aqui; o `next` só não pode reintroduzir repetição.
- **Correção do stop-gate** (`stop_hook_active`): portada antes desta spec; o RF-19 apenas registra que as faixas não mudam o hook.
- **Métricas no catálogo `contracts/nanoai-flow-mcp/v1/`** (RF-13 original): esse catálogo não mora na Community. As métricas agregadas são visão Enterprise (ADR 0008 §4) e entram no catálogo do umbrella (`docs/nanoai-flow-metrics.md`) em PR próprio. Aqui o RF-13 passa a ser "nenhum dado sai da máquina".
- **Descoberta "gate `static` falhou na worktree da linha `nano-flow`"**: não se aplica; o self-check da Community está verde.

## Descobertas

- Baseline Community 1.5.0 (2026-11-21, caracteres; tokens ≈ caracteres/3,2), indentado / compacto:
  - `tools/list`: 17 tools e 6.166 caracteres na edição Community; 42 tools e 13.620 com o overlay.
  - `nano_inspect_project`: 206 / 169.
  - `nano_doctor`: 822 / 535.
  - `nano_list_commands`: 1.328 / 1.091.
  - `nano_overview` (`write: false`): 2.954 / 2.189.
- Referência histórica, linha `nano-flow` 1.3.0: `tools/list` 41 tools e 12.979 caracteres; `nano_doctor` 3.170 / 1.967; `nano_overview` 3.800 / 2.860. O `doctor` da Community é menor porque o `doctor` completo ainda está marcado como oferta do overlay (muda com a pendência 3 da ADR 0008; remedir depois).
- `nano_overview` grava `OVERVIEW.md` por padrão (`write: false` desliga) — tool com cara de leitura tem efeito colateral. Follow-up fora do escopo.
- O stop-gate roda `check --skip-project-commands` e libera em `stop_hook_active`; nenhuma mudança necessária.
- Receipt é montado em `src/core/receipt.js` (`buildSummary`); `schemaVersion` validado por padrão `^1\.`, então 1.1 é aditivo.
- `verificationProof` lê o receipt mais recente de `.nano/receipts/<id>/summary.json`. Qualquer mudança de layout do receipt (spec 006, Frente 5) tem de manter essa leitura.
- O MCP `nano-flow` instalado nas máquinas roda o pacote global: validar sempre por `node ./bin/nanoctl.js`.

## Medições do Marco 1 (2026-11-21)

Script reprodutível: `node tools/measure-mcp.mjs` (caracteres do `text` do envelope MCP; `NANOAI_EDITION=community` para a oferta Community). Base = `origin/fix/incorpora-correcoes-e-specs-nano-flow`; depois = esta branch, padrão `concise`.

| Resposta | Base Community | Depois Community | Base overlay | Depois overlay |
|---|---|---|---|---|
| `tools/list` | 17 tools, 6.166 | 17 tools, 6.965 (+13%) | 42 tools, 13.630 | 42 tools, 14.563 (+7%) |
| `nano_inspect_project` | 281 | 180 (−36%) | 281 | 180 (−36%) |
| `nano_doctor` | 822 | 433 (−47%) | 3.553 | 865 (−76%) |
| `nano_list_commands` | 1.328 | 1.091 (−18%) | 1.328 | 1.091 (−18%) |
| `nano_overview` (`write: false`) | (oferta overlay) | — | 3.093 | 354 (−89%) |
| `nano_run_check` (`skipProjectCommands`) | 8.990 | 276 (−97%) | 8.990 | 276 (−97%) |

A `tools/list` cresce no Marco 1 porque as tools de fluxo ganharam `detail`, `issue` e `ciRound`; a redução dela é o Marco 5 (consolidação).

## Medições do Marco 5 (2026-11-21)

| `tools/list` | 1.5.0 | Depois do M1 | Depois do M5 |
|---|---|---|---|
| Community | 17 tools, 6.166 | 17 tools, 6.965 | 7 tools, 5.786 (−6% vs 1.5.0) |
| Overlay | 42 tools, 13.630 | 42 tools, 14.563 | 8 tools, 7.846 (−42% vs 1.5.0) |

Depois do merge da oferta por comprador (Community #13, ADR 0008), a Community expõe a superfície inteira: 42 tools antigas (13.630 caracteres) viram as mesmas 8 tools do overlay, 7.846 caracteres (−42%). O enum continua filtrado pela oferta, para o caso de alguma ação voltar a ser só Enterprise.

## Decisões

- Sem tool MCP nova: `stats` entra como parâmetro de `nano_generate_receipt` (coerente com a fase 2 de consolidar tools).
- Engine não embute preços: custo só com `pricing.yml` do projeto.
- Adapter de transcript lê chaves configuráveis (neutralidade); defaults documentados fora do core.
- Faixa padrão `standard` (nada fica mais frouxo que hoje sem declaração explícita); só humano rebaixa.
- `detail` padrão `concise`: economia por padrão, `full` preserva tudo.
- Faixa não relaxa o gate de verificação: com `require_verification_proof` ligado, até `trivial` precisa do check completo verde no commit atual.
- `usage` e `receipt stats` ficam locais (ADR 0008 §3); agregação entre repositórios é Enterprise.
- (M3) `usage.json` (adapter `file`) é incremento: depois de gravado no receipt, o arquivo vai para `.nano/state/usage.consumed.json`, para o próximo receipt não contar o mesmo uso duas vezes. Transcript é cumulativo: `stats` fica com a maior leitura de cada sessão (id opaco = hash do caminho; o caminho nunca entra no receipt) e soma as sessões da issue.
- (M3) Custo por modelo só com tokens por modelo: o transcript separa por modelo; `usage.json` com um só modelo atribui tudo a ele; vários modelos sem `perModel` = `cost: null` com aviso (nunca rateio inventado).
- (M3) Percentil por posição (nearest-rank); a tabela humana do `receipt stats` mostra mediana / p90 (o `ui-contract.md` falava em média; o blueprint P7 tirou a média do payload).
- (M3) O stop-gate não passa o transcript ao engine: ele só roda o check rápido e não gera receipt. O host informa o transcript com `nanoctl receipt --usage-from <arquivo>` (CLI aceita caminho fora do projeto) ou `usageFrom` relativo à raiz (MCP, com sandbox).
- (M3) Métricas agregadas `eng.*` ficam no catálogo do umbrella (RF-13, visão Enterprise), fora deste repositório.
- (M4) `receipts.jsonl` fica **fora** do git por padrão (o `database-contract.md` da spec 006 dizia versionado): versionar a linha depois do receipt muda o HEAD e invalida a própria prova de verificação (`headSha`), criando um laço receipt → commit → prova perdida. Quem quiser versionar tira a linha do `.gitignore`; o diff da tarefa já ignora `.nano/receipts/`.
- (M4) Os leitores (`verificationProof`, `stats`, `override stats`) leem JSONL **e** pastas, deduplicando por `receiptId`; o layout só decide onde se escreve. Assim trocar o layout não some nem cria prova (RF-29a).
- (M4) Receipt id ganha sufixo (`-1`, `-2`) quando dois receipts caem no mesmo milissegundo, para a linha não colidir no JSONL.
- (M5) A oferta é decidida pela tool antiga por trás da chamada (`resolveCall`): a tool consolidada só expõe no enum as ações da edição instalada, e uma ação do overlay chamada na Community é recusada como antes.
- (M5) Schemas das tools consolidadas são a união dos parâmetros das ações, com a primeira frase de cada descrição; só `target`/`action` é obrigatório quando não há padrão. Cada ação continua validando seus obrigatórios na chamada. Sem `additionalProperties: false` nem gramática forçada (RF-30).
- (M5) `next.js` continua puro e com os nomes antigos; a tradução para a superfície nova (`surfaceStep`) acontece na borda MCP. A CLI não muda.

- (M1) A CLI mantém `detail: full` como padrão (saída humana não muda, fora de escopo); o MCP usa `concise`. A linha `Próximo:` vai para stderr para não quebrar quem lê o JSON do stdout.
- (M1) Falha de gate gera `next` = repetir o check com o `fix` do primeiro gate reprovado (a tabela dizia `[]` com `why`; uma lista vazia não carrega `why` nem `fix`). Depois de `escalate_after` falhas seguidas do mesmo gate, o passo vira humano com a dica neutra.
- (M1) Check completo (comandos do projeto) é a própria prova de verificação: o gate `verification:proof` passa nele, senão a primeira prova ficaria inalcançável (o check completo exigiria um receipt que só ele produz). O check rápido continua exigindo o receipt verde do commit atual.
- (M1) "Rodada de CI" é um check marcado com `ciRound: true` / `--ci-round`; o engine não infere CI por variável de ambiente (neutralidade).
- (M2) O diff da tarefa vai da merge-base com a branch padrão (`origin/<default_branch>` ou `<default_branch>`) até o working tree, incluindo não rastreados; sem git ou com base desconhecida, `tier-underdeclared` e `oracle:tamper` não medem (passam com motivo) em vez de adivinhar. `.nano/receipts/`, `.nano/state/` e `.nano/history.jsonl` ficam fora: são evidência, não a tarefa.
- (M2) A faixa é medida só para a issue em foco (`check`/`accept`/`receipt` com `--issue`): o diff é do repositório, não de cada issue do trace-input.
- (M2) Override de achado (`tier:<faixa>` ou `<kind>:<arquivo>`) é só pela CLI (`nanoctl override add --issue --finding`); `nano_log_override` via MCP recusa `issue`/`finding`, para o agente não liberar o próprio achado.
- (M2) `oracle:tamper` é gate próprio do `check` (ao lado de `capability:oracle`), não item do score de força do oráculo: mudar o denominador do score alteraria a nota de todo projeto sem relação com trapaça.
- (M2) `skip`/`only` só contam quando a linha adicionada começa com a chamada (`test.skip(`, `@pytest.mark.xfail` etc.), para não reprovar strings e fixtures.
- (M1) `ceremony.yml` é lido em YAML de bloco: o parser do core não aceita mapas inline (`{ ... }`), então o exemplo do `api-contract.md` vale como estrutura, não como sintaxe.

## Interfaces e dependências

- Arquivos tocados: `src/core/mcp.js`, `src/core/mcp-tools.js`, `src/core/start.js`, `src/core/checks.js`, `src/core/accept.js`, `src/core/receipt.js`, `src/core/doctor.js`, `src/core/git.js`, `src/core/trace-input.js`, `src/core/work-items.js`, `src/core/templates.js`/`init.js`/`sync.js`, `src/core/capabilities.js`, `src/cli/main.js`, `schemas/receipt.schema.json`, `.nano/model/rules.md`.
- Novos: `src/core/next.js`, `src/core/usage.js`, `src/core/ceremony.js`.
- Lidos sem alteração: `src/core/verification.js`, `src/core/oracle.js`.
- Sem dependências externas novas.

## Validação

- `node ./bin/nanoctl.js check` em processo novo (gates completos).
- Script de medição de bytes por resposta (mesmo método do baseline) antes/depois, registrado em Descobertas.
- Teste de simulação de agente: encadear `next[0]` do `start` ao `receipt` nas faixas `trivial` e `standard`, com e sem `require_verification_proof`.
- Fixture de transcript com conteúdo-sentinela para o teste de vazamento.
- `tests/network-egress.test.js` verde (nada novo sai da máquina).

## Resultado e retrospectiva

(2026-11-21) Cinco PRs empilhados na Community (M1 #15, M2 #16, M3 #19, M4 #21, M5 #23), mergeados na `main` (a6534a3) e liberados na 1.6.0. Suíte cresceu de 414 para ~560 testes, todos verdes; gates de idioma, pacote e o self-check (agora com `oracle:tamper` sobre o próprio diff) verdes.

Pendente fora desta pilha: catálogo `eng.*` no umbrella (visão Enterprise), stop-gate repassando o transcript ao `receipt` (hoje o host chama `receipt --usage-from`), dogfood com adapter de uso ativo (o fluxo completo foi exercitado sem adapter; ver Progresso), `nano_overview` read-only por padrão.

(2026-11-27, antes da 1.9.4) Fechados dois pendentes: o hook Stop grava `transcript_path`, `session_id` e a hora em `.nano/state/transcript.json` (só quando mudam) e o `receipt` com `usage.adapter: transcript-jsonl` o usa sem `--usage-from`. O ponteiro é validado (`.jsonl` da sessão, dentro da raiz de transcripts do host, da sessão atual quando exportada) e a proveniência vai para `usage.provenance`; ponteiro ausente ou recusado deixa o receipt sem uso e com `usageReason`. `nano_overview` passou a ser read-only por padrão (`write: true` grava); a CLI segue gravando o `OVERVIEW.md` (sem `--json`), o `deep` devolve o protocolo no retorno e o `onboarding-score` não exige mais o arquivo.

Fechamento (2026-11-21): o dogfood mostrou o valor das faixas e do `accept`: a própria issue de fechamento foi declarada `standard` e o gate exigiu `complex` pelo tamanho do diff e pelo path sensível. Lição para quem usa: declarar a faixa depois de estimar o diff, não antes. O `next` encadeou `start` → `check` → `accept` → `receipt` sem passo fora de ordem e terminou vazio.
