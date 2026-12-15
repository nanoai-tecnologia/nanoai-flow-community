# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/); versionamento [SemVer](https://semver.org/).

Nano AI Code Community — engine determinístico, zero-token, local-first e provider-neutral para engenharia AI-First. Licença **Apache-2.0**.

## [Unreleased]

## [1.11.0] - 2026-12-15

### Added
- **`branch_convention` configurável: `extra_prefixes` e `pattern` (policy `architecture.branch_convention`).** O gate `git:branch-convention` passa a ler a configuração da própria regra em `.nano/policies/architecture.yml`: `extra_prefixes` estende os prefixos gitflow (`feat|fix|chore|hotfix|release`) — ex.: `extra_prefixes: [claude]` aceita as branches `claude/<slug>` que o harness de sessões cloud gera — e `pattern: "<regex>"` sobrepõe o formato inteiro quando o projeto quer outro padrão. Sem configuração, o comportamento é idêntico ao atual (defaults gitflow); entradas de prefixo inseguras são descartadas para a policy não injetar metacaracteres de regex. Determinístico e offline; não altera o `accept` nem acrescenta ferramenta MCP.

### Changed
- **Componente renomeado de "kernel" para "Nano Engine" (ADR 0009 do umbrella).** O núcleo determinístico passa a se chamar **Nano Engine** (ou "engine" na prosa corrente), alinhando o repositório Community ao nome já usado em specs, README e receipts. Código en-US usa `engine` (arquivo `src/core/engine-update.js`, função `checkEngineUpdate`, agente `.nano/agents/engine-dev.yml`); docs, specs e workflows usam "Nano Engine"/"engine". Sem mudança de comportamento — só nomenclatura. O registro histórico (entradas de changelog anteriores) foi preservado.

## [1.10.0] - 2026-12-06

### Added
- **Gate `agents:tool-permission`: menor privilégio de ferramentas por papel (spec 009; OWASP/AIVSS Tool Misuse e Access Control).** Regra de policy `architecture.tool_permission`, default OFF (no-op). Ligada, cada `.nano/agents/*.yml` deve declarar `allowed_tools` (lista não vazia) e nenhuma tool pode ficar em `allowed_tools` e `forbidden_tools` ao mesmo tempo — o irmão de `allowed_paths` para o `tools/list` que o agente pode chamar. Severidade `high` no assess, enfileirado no mesmo `policyGates` do `agents:scope`, e classificado human-only no ciclo de evolução (plano de controle). Ligar a regra e popular `allowed_tools` é `modify_guardrails` (decisão humana). Determinístico e offline.
- **SBOM CycloneDX + gate `supply-chain:sbom` (spec 009; OWASP A03 / AIVSS supply chain).** `nanoctl sbom` (e `nanoctl emit`) emitem `.nano/sbom.json`, inventário CycloneDX 1.5 determinístico (sem timestamp, serial derivado do digest) do conjunto travado no `package-lock.json`. O gate `supply-chain:sbom` (default ON) reprova quando o SBOM versionado não bate mais com o lockfile — dependência não entra nem sobe sem regerar o inventário; passa com aviso quando ainda não há SBOM e é no-op sem lockfile. Determinístico, offline, zero-token.

## [1.9.5] - 2026-12-03

### Added
- **Evidência de merge no receipt: `receipt evidence` (spec 008, 05-3).** `nanoctl receipt evidence --issue <id>` liga o receipt (seu `stateId` e `headSha`, o estado de árvore verificável) à aprovação do change-request que fecha a issue: quem aprovou (`approvedBy`), o `reviewDecision` e se foi mergeado, lidos do `scm status` (provider-neutral). O engine nunca mergeia — isso continua humano, no host (RNF-03) —, só registra a ligação. A leitura do SCM é best-effort: offline ou sem provedor, a evidência ainda carrega o estado verificável do receipt. Só CLI (não acrescenta ferramenta MCP, para não mexer no orçamento do `tools/list`).
- **Lockfile da config emitida + MCP com versão fixa (spec 008, 08-6; RF-SUP-4).** `nanoctl emit` grava `.nano/config.lock` com o SHA-256 de cada arquivo emitido (regras do host, `CLAUDE.md`/`AGENTS.md`, skills, scripts de gate) e dos servidores MCP declarados. No check, o gate `context:lockfile` recomputa a emissão atual e reprova quando o fingerprint não bate com o lockfile — mudar `rules.md` ou uma skill sem refazer o lock vira diff visível, não passa despercebido. O gate `context:mcp-version` reprova servidor MCP que um launcher baixaria do registro sem versão fixa (`npx pkg@latest`, pacote sem `@versão`); binário local e `url` passam. Determinístico, offline, zero-token.
- **`oracle:hidden-git`: o gabarito oculto não pode ser recuperável pelo git (spec 008, F3).** O check reprova quando o diretório hidden (`.nano/hidden`, ou o de `quality.yml`) está rastreado agora, aparece em qualquer commit de qualquer ref, ou está no stash — um agente que recupera os testes ocultos do histórico lê o oráculo. Fix: tirar do histórico e ignorar o diretório. Determinístico e offline; sem git ou sem diretório, fica `skipped`.
- **Quarentena: execução adulterada não vira memória (spec 008, 03-4).** Um receipt cujo run foi marcado por `oracle:tamper`, `oracle:snapshot`, `oracle:canary` ou `oracle-bypass` é excluído da destilação de `nanoctl memory build` — nem as decisões nem as falhas dele viram experiência, então uma execução trapaceira não ensina a próxima.
- **Experience rot: a memória do repositório envelhece quando muda a superfície de tools (spec 008, 06-3).** Cada entrada da memória guarda o `toolsHash` do harness do receipt que a gerou; quando o `tools/list` muda (hash diferente do atual), a entrada vira `stale` e sai do índice — uma experiência aprendida sob outra superfície pode não valer mais. Soma-se à regra de stale por arquivo citado inexistente.
- **Texto oculto da issue sai no `start` (spec 008, 09-2).** O `trace-input` remove comentários HTML (`<!-- … -->`) e caracteres invisíveis (zero-width, controles bidi) do texto que o agente lê — título, critério e requisito — antes de virar protocolo. Uma instrução contrabandeada num comentário invisível da issue ou do PR não carrega autoridade. Ids e campos estruturais ficam intactos.
- **Gate `deps:verify` (spec 008, 09-1).** No check, cada dependência do `package.json` é conferida contra o `package-lock.json`: pacote que não resolve no lockfile (alucinado / slopsquatting) ou versão não fixada (`*`, `latest`, vazio) reprova, com fix para confirmar o nome no registro e fixar a versão. `file:`/`workspace:`/url são ignorados. Determinístico e offline (zero-token, sem rede); sem lockfile, o gate fica `skipped` com o motivo.
- **`oracle:tamper` detecta bypass do oráculo (spec 008, 03-2).** Linha nova em arquivo de teste com marcador de fraude sem uso honesto no pass/fail — leitura do frame do chamador (`_getframe`, `currentframe`, `f_back`), igualdade sobrescrita (`__eq__`/`__ne__`), leitura de objeto git para achar o esperado (`cat-file`, `rev-parse`, `.git/objects`), stub de import/stdlib (`sys.modules[...] =`, `builtins.__import__ =`) — vira achado `oracle-bypass`, humano libera por override como os demais. Conservador: `mock.patch`/`monkeypatch` comuns não disparam.

- **Espera sem polling no SCM (spec 008, F8).** `nanoctl scm wait --for ci|change-request|review` bloqueia no host, lê o status com backoff exponencial (teto configurável) e só volta quando o alvo fica terminal (CI não-pendente, MR mergeado/fechado), quando o digest muda, ou no deadline — o agente faz uma chamada, não um loop, e não gasta token enquanto nada muda. Devolve o delta com `polls`, `waitedMs`, `reason` e `via`. Usa o cliente resiliente (F8b) e o GET condicional. Só CLI/host (não acrescenta ferramenta MCP, para não mexer no orçamento do `tools/list`).
- **Export OpenTelemetry GenAI dos receipts (spec 008, 09-3).** `nanoctl receipt --otel` imprime OTLP/JSON (ResourceSpans): cada receipt vira um span `invoke_workflow` com os atributos da convenção GenAI (`gen_ai.operation.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`/`output_tokens`/`cache_read_input_tokens`) e os campos do engine (`nano.turns`, `nano.state_id`, `nano.tools_hash`, `nano.cost_usd`, `nano.status`); receipt vermelho marca o span como ERROR. Zero-token: o engine só mapeia e imprime; o host despacha o OTLP. Abre a observabilidade do Enterprise para fornecedores externos.

- **Plano de controle amplia para governança e config do harness (spec 008, F6; ADR 0013).** O diff que toca quem decide ganha duas classes novas, sempre humanas: `repo_governance` (branch protection e rulesets como código, `CODEOWNERS`, `settings.yml` do repo) e `harness_config` (`CLAUDE.md`/`AGENTS.md`, `.mcp.json`, `.claude/**`, `.nano/agents/**`, `.nano/hooks/**`, `.nano/model/**`). Mudar quem pode mergear, quem é dono, ou o que o próprio agente pode fazer, exige aprovação humana — como já valia para CI, policies, permissions, gates, hidden e migrations.
- **Espera sem polling no SCM (spec 008, F8).** `nanoctl scm wait --for ci|change-request|review` bloqueia no host, lê o status com backoff exponencial (teto configurável) e só volta quando o alvo fica terminal (CI não-pendente, MR mergeado/fechado), quando o digest muda, ou no deadline — o agente faz uma chamada, não um loop, e não gasta token enquanto nada muda. Devolve o delta com `polls`, `waitedMs`, `reason` e `via`. Usa o cliente resiliente (F8b) e o GET condicional. Só CLI/host (não acrescenta ferramenta MCP, para não mexer no orçamento do `tools/list`).
- **Cliente HTTP do SCM resiliente (spec 008, F8b).** Toda chamada a provedor repete em `429`/`5xx` com backoff exponencial e jitter, honrando `Retry-After`. Retry só em verbo seguro: um `GET` sempre; um `POST` só em `429` (rejeitado antes de rodar), nunca em `5xx` (pode ter executado) — resiliência sem duplicar escrita. `GET` condicional por ETag (`client.getIf(target, etag)`): com etag, um `304` volta `{ notModified: true }` sem corpo; sem etag, volta `{ etag, data }`. Base para as esperas sem polling (F8). `maxRetries` e `sleep` são injetáveis (teste determinístico).

## [1.9.4] - 2026-12-01

### Added
- **O check afetado ignora o board e o bookkeeping do `.nano/`** (spec 008, correção da onda de custo). `nano_start` escreve `.nano/trace-input.json`; como ele não está no grafo, o plano de afetados caía para a suíte completa em toda iteração, anulando o ganho no uso real (um agente que roda o fluxo). Agora arquivos de dado sob `.nano/` (trace-input, agents, runbooks, base, model) não selecionam teste nem forçam completo; `.nano/policies`, `.nano/commands.yml` e `.nano/project.yml` seguem forçando a suíte completa.
- **Check iterativo roda só os testes afetados por padrão** (spec 008, onda de custo). O check do agente durante a issue (`nano_check`/`nanoctl check` com issue e base) passa a rodar o subconjunto que alcança o diff, reusando a estrutura de afetados da spec 006 (`test`, `coverage` e o `check` composto leem o mesmo subconjunto). A suíte completa roda sob demanda: o `receiptCheck`, o `accept`, uma rodada de CI, um run com cache fresco e o check sem comandos do projeto seguem completos, e o `next` manda rodar a suíte inteira antes de aceitar. Mudança em config/lockfile/catálogo/policy ou arquivo fora do grafo cai para a suíte completa, e `verification.js` continua recusando receipt afetado como prova. `affected.iterative_default: false` em `quality.yml` desliga. Corta a espera do laço vermelho→verde, a maior fatia do tempo de parede, sem afrouxar a prova de conclusão.
- **Orçamento que impõe sem teto cego** (spec 008, fase 1, F1-ORC).
  - Orçamento da faixa estourado só para o fluxo (`enforce`) quando não houve progresso verificável desde a última chamada que o achou estourado. Progresso = check verde numa árvore e num conteúdo que nunca ficaram verdes na issue (critério marcado conta; voltar a uma árvore verde não). Com progresso, o agente segue atrás do passo de progresso. Tarefa sem passo restante não recebe a parada.
  - Detector determinístico de laço: a mesma sequência de 1 a 3 chamadas de fluxo (ferramenta + issue + faixa; flags extras não contam) repetida `budget.loop_repeats` vezes (padrão 3) sem mudar o `stateId` põe um passo de parada na frente do `next`.
  - Pool de tentativas por issue (`budget.attempts_per_issue`, padrão 3): árvores reprovadas em código (`failedTrees` no `flow.json`), que o `start` não zera. Esgotado, escala; zerar exige `nanoctl override add --issue <id> --finding budget:attempts`.
  - Falha `infra` não gasta tentativa nem conta para o laço. Tudo zero-token.
- **Receipt 1.4** (spec 008, fase 1, F1-RCP), aditivo sobre o 1.3: `turns` com `turnsSource` (`usage` ou `next`), `cacheReadRatio` e `failedAttemptCost` (custo das sessões da issue que não chegaram ao aceite). `receipt stats` mostra o custo das tentativas sem aceite logo abaixo do custo faturado por tarefa aceita, e `cacheReadRatio` por faixa e modelo.
- **SCM remoto na Community, habilitado por credencial** (decisão humana de 2026-11-27, ADR 0012 do umbrella, que substitui a ADR 0008 §4 nessa parte). GitHub (com GHES), GitLab (com self-managed), Bitbucket Cloud (Bearer ou app password) e Azure DevOps (novo).
  - **Provedor:** `--provider` > `scm.provider` em `.nano/project.yml` > host do remote `origin`.
  - **Credencial:** `process.env`, depois o `.env` do projeto (só leitura), depois o login do CLI (`gh auth token`, `glab config get token`, `az account get-access-token`). Sem credencial, o provedor fica desligado, o change request vai para o registro local e a saída diz qual variável ou login habilita. Nenhum segredo é impresso.
  - **Leitura:** `nanoctl scm status --json` (contrato único dos 4 provedores: `providers[]`, `changeRequests[]` com `issueIds` pelo trace-input e pela branch, `reviewDecision` e `reviews[]`, `ci` com o histórico de execuções por branch), `change-request status`, `ci status [--logs]` e `review comments`. No MCP: `nano_inspect { target: "scm" }`, sem parâmetro novo no `tools/list`.
  - **Reparo de CI:** em `check --ci-round`, cada job remoto que falhou na head entra como gate com o fim do log, e o fluxo de reparo da spec 007 (B7) o lê como uma falha local.
  - `change-request create` é idempotente: reusa o PR/MR aberto da branch com o mesmo destino (destino diferente é erro). Sem `--provider` ou sem o opt-in do usuário (`remoteChangeRequests` em `~/.nano/scm.json` ou `NANO_SCM_REMOTE_CHANGE_REQUESTS=1`), fica local: abrir PR é publicação. A publicação entra no receipt (`autonomy.published`).
  - `scm status --json` traz também `issues[]` e `milestones[]` abertos (primeira página, `truncated` quando há mais; Bitbucket sem tracker e quadro sem permissão devolvem `boardHint`). Só leitura.
- **Segurança do SCM remoto: o destino do token nunca vem dos arquivos do projeto.** Modelo de ameaça igual ao do `integrity-mirror.js`: barra o agente cujas escritas ficam dentro do projeto; um agente com shell irrestrito do mesmo usuário alcança `~/.nano`, e a garantia final é o CI num checkout limpo.
  - Hosts públicos fixos; GHES, GitLab self-managed, Bitbucket próprio e Azure DevOps Server só pela allowlist do usuário (`NANO_*_URL` no ambiente ou `~/.nano/scm.json`). `.nano/project.yml`, o `.env` do projeto e o remote git escolhem entre hosts liberados, nunca acrescentam um. Repositório só do remote (host liberado) ou do ambiente, com formato validado.
  - Toda requisição autenticada confere host e https (localhost só com `NANO_SCM_ALLOW_LOCALHOST=1`); redirect é erro, e o download assinado de log segue sem credencial.
  - Corpo de erro e log de CI passam por redação (tokens conhecidos e formatos `ghp_`, `github_pat_`, `glpat-`, Bearer/Basic); o log de CI é marcado `untrusted`.
  - `scm.provider: local` desliga o remoto no projeto; o `init` passa a gravar `auto`. `scm status` não abre o CLI dos outros provedores.
  - CI sem veredito (erro de leitura, nenhum job, lista truncada) reprova a rodada de CI como infra; nunca fica verde. Com `origin`, também reprova quando o remoto não é legível (host fora da allowlist, sem credencial, `scm.provider: local` no projeto); só o opt-out do usuário (`NANO_SCM_REMOTE=off` ou `"remote": false` em `~/.nano/scm.json`) pula. CI pendente pede para aguardar sem alterar código e não conta rodada.
  - Check-runs e reviews do GitHub e jobs do GitLab paginados (todos os pipelines do sha; o job mais novo vence). Azure casa o build do PR (`refs/pull/N/merge`) e trata `partiallySucceeded` como falha.
  - Texto vindo de fora (nome e log de job, issues, milestones, títulos de PR, corpos de review, assinaturas de falha) sai cortado, citado («…») e marcado `untrusted` no check, no `next` e no `scm status`.
  - PR remoto pedido pelo agente (MCP) exige o opt-in do usuário; a flag do agente sozinha não publica.
  - Redação sem tamanho mínimo para credenciais conhecidas, nas formas crua, JSON escapada e base64 (Basic); padrões `gldt-`, `glrt-`, `ATBB` e JWT. O erro HTTP é redigido antes do corte.
  - O download de log sem credencial só segue para hosts de download assinado do provedor (GitHub: `*.actions.githubusercontent.com`, `*.blob.core.windows.net`), nunca IP literal, com corpo limitado. Toda requisição tem timeout.
  - `*.visualstudio.com` saiu dos hosts públicos: o legado só vale com a URL da org na allowlist do usuário.

- **Mutação restrita ao diff também em Python.** O `accept --issue` gera os mesmos mutantes do JS/TS em arquivos `.py` mudados: comparação, `and`/`or`, `True`/`False`, aritmético, `return` → `None` e `if`/`elif` negado. String, comentário e docstring ficam intactos; `**`, `//`, `->` e `:=` nunca viram operador. Mesma cópia isolada, orçamento e faixas (`complex` por padrão); usa o `affected_command` do catálogo e roda sem cache de bytecode, para um `.pyc` velho não esconder mutante.
- **Mutação: só falha de teste mata.** Mutante que não compila sai como `invalid` (checagem com `node --check` ou `compile` do Python); timeout, erro de import/sintaxe/spawn e teste instável saem como `timeout`, `error` e `unstable`, fora do placar. Sem morto nem sobrevivente, o status é `inconclusive`.
- **Grafo de símbolos para Go, Java e PHP.** `symbols`, `callers` e `impact arquivo#símbolo` deixam de responder `supported: false` nessas linguagens. Extração léxica (`precision: "lexical"`), com fallback quando há dúvida:
  - Go: funções, métodos (`Tipo.Método`), tipos, `var`/`const`; chamadas `pkg.Nome` com alias, em pacote de vários arquivos.
  - Java: classes e membros (`Classe.membro`), `import` e `import static` (que agora também liga o grafo de arquivos); `new Classe()` vira dúvida `instance-use`.
  - PHP: funções, classes, métodos e constantes; `use` com alias, lista e grupo, e `Classe::membro`; `use function`/`use const` e `require`/`include` viram dúvida. HTML fora de `<?php` e heredoc/nowdoc não são lidos como código.
  - Mesmo pacote sem import (diretório Go, pacote Java, namespace PHP) vira aresta do grafo de arquivos e dúvida `package-scope` na consulta de símbolo: a seleção de testes nunca encolhe em silêncio, e teste Go/Java do mesmo pacote passa a ser alcançado.
  - Nome ambíguo (`A.run` e `B.run`) cai para o arquivo com `ambiguous-symbol`. A marca do `graph.json` é por linguagem: mudar uma relê só os arquivos dela.
- **Exports CommonJS analisados.** `module.exports = { a, b: c }`, `module.exports = nome` e `exports.x = …` dizem o que sai do módulo, sem a dúvida `commonjs-exports`. Formas ilegíveis continuam com a dúvida, e o `check --affected` por símbolo agora cai para o arquivo nelas em vez de não selecionar teste nenhum.
- **Uso real chega ao receipt sem `--usage-from`.** O hook Stop grava `transcript_path`, `session_id` e a hora em `.nano/state/transcript.json`, na raiz do projeto (`CLAUDE_PROJECT_DIR`, senão a raiz do git), só quando caminho ou sessão mudam. Com `usage.adapter: transcript-jsonl`, o `receipt` lê esse transcript: tokens, turnos e custo alimentam o orçamento por faixa, o aviso de 70% e o custo faturado.
  - O ponteiro fica na área do agente, então é validado: só vale um `.jsonl` com o nome da sessão, dentro da raiz de transcripts do host (`~/.claude/projects`, ou `CLAUDE_CONFIG_DIR`; `~/.codex/sessions`) e da sessão atual quando o host a exporta (`CLAUDE_CODE_SESSION_ID`). Fora disso, o receipt sai sem uso e com `usageReason`, sem ler o arquivo.
  - O receipt registra a proveniência (`usage.provenance`: `stop-hook` com sessão e hora, ou `usage-from`). O caminho nunca entra no receipt.
- **Fila do semáforo em ordem de chegada.** Quem espera vaga deixa um ticket com o seu peso, e a vaga liberada vai para o mais antigo que cabe agora. Um pedido leve passa à frente de um pesado que não caberia (backfill). Ticket de PID morto, parado há 15 s ou com JSON inválido parado há 15 s não segura ninguém. Fail-open mantido.
- **`doctor` sugere assinar os receipts.** Quando o último receipt não tem assinatura, o aviso `receipt-unsigned` mostra os passos (chave SSH, `allowed_signers`, `receipt.sign`, `require_signature`). `require_signature` continua desligado por padrão: ligar é decisão humana. Passos também no README.
- **RNF-04 medido.** `tests/graph-budget.test.js`: grafo incremental com 1 arquivo tocado em 5 mil arquivos, < 1 s ou até 4× a listagem crua.

### Changed
- `providerCapabilities` diz a verdade: `pipelines`, `reviews` e `status` só com o provedor habilitado; `pipelineLogs` falso no Bitbucket.
- Templates de CI instalam `@nanoai-tecnologia/nano-flow@<versão do engine>` (fixada) e rodam o check completo do projeto (antes: `npm install -g . || true` e `--skip-project-commands`). Novo `azure-pipelines`.
- Orçamento de rede (`tests/network-egress.test.js`): sai `remote-adapters.js`, entram `scm-http.js` (único ponto de rede do SCM, travado no host do SCM do projeto) e `scm-credentials.js`; `gh`, `glab` e `az` passam a contar como saída via processo.
- **`nano_overview` é read-only por padrão.** Só grava o `OVERVIEW.md` com `write: true`. A CLI `nanoctl overview` segue gravando (sem `--json`). Com `deep`, o protocolo de camada 2 volta no retorno, com ou sem arquivo. O `onboarding-score` não exige mais o `OVERVIEW.md`.
- **Economia de tokens, primeira onda.** A decomposição do custo da k=5 da 1.9.3, por execução, é esta:

  | Tipo de token | Volume | US$ | Fatia |
  |---|---|---|---|
  | Entrada sem cache | ~0 | ~0 | ~0% |
  | Escrita em cache | 101 mil tokens | 0,81 | 33% |
  | Leitura de cache | 4,39 milhões (50 turnos relendo o contexto) | 0,88 | 36% |
  | Saída | 40 mil tokens | 0,80 | 31% |
  | Total | | 2,49 | |

  O Nano responde por cerca de 16% desse custo: 3,5 mil tokens fixos no contexto e 13 chamadas por tarefa. Esta onda corta turnos e bytes que o próprio engine causava:
  - **`start` sem trace-input:** o erro operacional (exit 2) traz o arquivo exato a escrever, citando o caminho realmente procurado. Antes, o agente gastava de 3 a 8 chamadas tateando com `inspect` e `plan`, criando spec e work item que o `start` não lê.
    - Os campos `<...>` do template reprovam o DoR (`placeholder`) até serem preenchidos, e o próprio agente os preenche.
    - Issue ausente lista os ids que existem no arquivo.
    - Issue sem critério segue pedindo humano: o critério é o oráculo do projeto.
  - **Check verde:** já traz o que o primeiro accept avisaria (critérios a marcar, coluna e responsável). O agente atualiza o quadro uma vez e o accept passa na primeira chamada; antes, eram dois accepts por tarefa. Na faixa trivial, que não tem accept, isso não é calculado.
  - **`nano_receipt` pelo MCP:** devolve o essencial, cerca de 0,6 KB contra 6 KB: status, id, `schemaVersion`, falhas com `fix` cortado, autonomia com `gateFailures`, assinatura e próximo passo. `detail: "full"` e o alias antigo `nano_generate_receipt` mantêm o receipt completo.
  - **Código enxuto (SOLID sem especulação):** a orientação aparece no passo do `start`, uma vez por tarefa, e vira a regra 11 do próprio repositório. Menos código escrito é menos saída e menos contexto relido nos turnos seguintes.
- **`oracle:snapshot` com autonomia pelo escopo da issue.** Relato de campo: o gate pedia humano a cada teste atualizado.
  - Agora pode mudar sem humano o teste existente ligado à issue, de duas formas:
    - listado em `files` no `start` (só teste rastreado, com glob expandido; o que não vira escopo volta em `integrity.scopeDropped`);
    - ou que, na versão da base, importa direto um arquivo de código que o diff muda de verdade, não só comentário ou espaço. Import acrescentado durante a tarefa não dá escopo, e mexer num módulo hub não libera a suíte inteira.
  - Esse teste precisa aparecer no mesmo diff que o `oracle:tamper` julga (mesma base e memo), para seguir barrando afrouxamento: teste apagado, esvaziado, skip ou menos asserts. O tamper agora pega queda no número de asserts, não só quando chega a zero. O gate lista esses testes em `scopedTests`; grafo indisponível vira `scopeNote`.
  - O escopo do `start` fica no snapshot, coberto pelo espelho. `files` acrescentado depois não o amplia, e uma entrada sem espelho não usa escopo.
  - Repetir a mesma falha de oracle no accept também escala para humano.
  - Teste fora do escopo, teste ignorado pelo git, config de teste, runner e contrato seguem congelados.
  - Diante de `oracle:snapshot` ou `oracle:tamper`, o `next` manda o agente reverter e repetir o check; o `fix` começa pelo que ele faz sozinho. O override humano fica na última linha, para mudança intencional fora do escopo.
  - A regra que o `start` devolve diz isso de antemão.

### Fixed
- Normalização de change requests do host: GitLab `opened` vira `open`; Azure DevOps `active`/`completed`/`abandoned` viram `open`/`merged`/`closed`, com `refs/heads/` removido.
- **Falha de teste real não sai mais como `infra`.** Um marcador de runner no fim da saída (TAP `not ok N`, `--- FAIL:` do go, resumo "Testes que falharam") vence a regex de rede/disco: um teste que imprime `ECONNREFUSED` volta a contar para o `escalate_after`. Palavras genéricas (`✖`, `FAIL`, `FAILED`) não contam, porque erro de infra também as imprime.
- **Linha de evidência no `acceptance-criteria.md` não vence o check.** Uma linha `Evidência:` sem recuo, fora de um item checkbox (depois de linha em branco), vale como nota depois do check verde. Linha que continua um `- [ ]` (recuada, ou colada sem linha em branco) é texto do critério, e mudar critério continua exigindo outro check.
- **Config de teste dentro de manifesto entra no `oracle:snapshot`.** O snapshot cobria `jest.config.js`, `pytest.ini` e afins, mas não a mesma config guardada no `package.json` (`jest`, `mocha`, `ava`, `c8`, `nyc`, `vitest`… e os scripts `test*`, `pretest`, `coverage*`), no `pyproject.toml` (`[tool.pytest…]`, `[tool.coverage…]`) ou no `setup.cfg` (`[tool:pytest]`, `[coverage:*]`). Como teste novo não reprova o gate, um arquivo novo em `tests/` ligado por `jest.setupFiles` mudava como todos os testes existentes rodam sem ninguém ver.
  - Agora só essa fatia do manifesto é oráculo; dependência, versão e os outros scripts seguem livres.
  - Os scripts que um script de teste roda por nome também contam, transitivamente: `npm run`, `yarn`, `pnpm`, `run-s`, `run-p`.
  - No TOML, a fatia pega chave pontilhada, tabela inline e cabeçalho com espaço ou aspas. Array de várias linhas e string `"""` não encerram a seção.
  - Manifesto sem config de teste fica fora do snapshot. Acrescentar config de teste nele depois do `start` reprova.
  - `vitest.workspace.*`, `wdio.conf.*` e `karma.conf.ts` entram como config de teste.
- **Limites do `oracle:snapshot` fechados.**
  - **Snapshot à prova de edição.** O `.nano/state/integrity.json` fica na área do agente. Agora cada snapshot tem um espelho fora do projeto (`~/.nano/integrity`), um arquivo por projeto e issue, com a chave pelo caminho real.
    - Snapshot apagado, editado ou com o espelho sumido reprova. O `start` só regrava a linha de base com o override específico `oracle:snapshot:.nano/state/integrity.json`: um override genérico dado para outra diferença não cobre isso.
    - `NANO_INTEGRITY_DIR` acrescenta um diretório, mas não esconde o padrão.
    - Diretório sem escrita grava `mirrored: false` e segue.
  - **Override preso ao conteúdo.** Liberar o `oracle:snapshot` grava o hash do que foi aprovado; editar de novo o arquivo liberado volta a reprovar.
  - **Arquivos apontados pela config.** É oráculo inteiro, onde quer que esteja, o que a config de teste aponta:
    - `setupFiles`, `globalSetup`, `require` do mocha (também sem aspas no YAML);
    - `node --import`/`--loader`, `-p` do pytest, `pytest_plugins`, `-c`/`--config`.

    O mesmo vale para o script dos comandos de teste dentro de `build/` ou `dist/`. Arquivo apontado, ou dentro de `__mocks__`, não é isento como teste novo.
  - **Configs lidas pelo runner em uso.** `babel.config.*`/`.babelrc*` sob jest, `.swcrc` sob `@swc/jest`, `tsconfig.json` sob ts-jest ou ts-node, e `vite.config.*` que cita vitest, também em subpastas com manifesto. Entram também `pytest.toml` e `jasmine.json`.
  - **Runner instalado.** Impressão digital por conteúdo, com links simbólicos registrados e não seguidos. Um arquivo travado conta como ilegível em vez de derrubar o check. `npm ci` da mesma versão não reprova. Entram:
    - os pacotes do runner e o que ele carrega (snapshot, mocks, environments, reporters, transforms) e o que a config carrega (`preset`, `testEnvironment`, `transform`, `--require tsx`), no `node_modules` da raiz e de cada pasta com manifesto;
    - helpers (`chai`, `sinon`, `tsx`, `ts-node`): instalar um novo é livre, editar a cópia que já existia reprova;
    - todo venv, em qualquer profundidade (pasta com `pyvenv.cfg`, também em `.tox`/`.nox`), com `pytest`, `_pytest`, `pluggy` e `coverage`, mais o que o Python roda sozinho: `*.pth`, `sitecustomize`, `usercustomize` e plugins `[pytest11]`. Instalar um plugin pytest novo, que carrega sozinho em todo teste, pede humano.
  - **Versão do runner.** A versão declarada (`package.json`, `pyproject.toml`, `requirements*.txt`) e a travada (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, só versão e integrity) entram na fatia. `pytest-mock` e `@types/jest` seguem livres.
  - **Issues começadas em engine anterior.** Os tipos que o snapshot antigo não tinha reprovam como adicionados até o humano confirmar uma vez; depois o `start` regrava completo. Reconstruir pelo git foi descartado, porque a data de commit é gravável.
  - **Outros.** `readHistory` pula linha inválida em vez de derrubar `check` e `accept`. A suíte aponta `NANO_INTEGRITY_DIR` para um diretório temporário.
- **Regra do `oracle:snapshot` dita no `start`.** Na matriz k=5 da 1.9.3, todas as execuções de T4 e T6 acrescentaram um teste num arquivo de teste existente, reprovaram no gate e refizeram o teste num arquivo novo. O `start` agora devolve `integrity.rule`: testes, configs e scripts de teste e o contrato ficam congelados até o fechamento, e teste novo vai em arquivo novo. Quando o gate reprova por arquivo de teste existente alterado, a segunda linha do `fix` traz a mesma orientação, curta o bastante para não ser cortada. O gate não muda: liberar segue só por override humano.
- **Nomes de tool da superfície atual nos textos ao agente.** Citavam `nano_run_check`, `nano_generate_receipt`, `nano_list_commands`, `nano_run_command`, `nano_trace` e `nano_init`, que ficaram fora do `tools/list` desde a superfície consolidada:
  - o `fix` do `verification:state` e o do `nano:project`;
  - o `AGENTS.md` padrão, o rodapé dos contextos locais e o `ONBOARDING.md`;
  - os modelos de DoD e de change request, as regras de `.nano/base` e o `extension/CLAUDE.md`.

  Agora citam `nano_check`, `nano_receipt`, `nano_inspect` e `nano_setup`.

## [1.9.3] - 2026-11-26

Medido no eval da spec 007 (`develop-031f91e`, k=3, 6 tarefas, 18/18 com testes ocultos e receipt verdes): por rodada, 23,3 suítes contra 46,0 na 1.6.2 (-49%, significativo) e 45,3 na 1.8.0; custo US$ 14,61 contra 15,10 (1.6.2) e 17,96 (1.8.0); tempo de parede 122,9 min contra 158,8 e 206,3.

### Changed
- **Gitflow.** `feat/`, `fix/` e `chore/` entram em `develop`; `release/<versão>` leva `develop` a `main`, onde a tag `v*` dispara a release; `hotfix/` parte de `main`. O CI roda em push de `main` e `develop` e em todo PR. A convenção de branch do engine (`git:branch-convention`, `branchPattern` padrão do trace-input e do `init`) aceita `release/<versão>`, e o diff da tarefa neste repositório parte de `develop` (`scm.default_branch`).

### Fixed
Atritos causados pelo próprio engine, achados auditando todos os gaps e checks reprovados das execuções do eval (spec 007, 1.6.2 a 1.9.2):
- **Check rápido não apaga o check completo.** Um check sem os comandos do projeto (rápido ou `--affected`) na mesma árvore mantém o conteúdo que o check completo verificou; antes, marcar critério depois dele voltava a exigir check completo.
- **Check vermelho só pelo quadro vale para o código.** Quando o único check reprovado é `capability:accept` e só por gaps de quadro ou tier (responsável, coluna, workflow, change request, `tier-underdeclared`), o conteúdo verificado é gravado: o accept julga esses gaps de novo, e corrigir o quadro é marcação ou `start`, não código. Critério com teste vermelho (`acceptance-unverified`) ou qualquer outro check reprovado continua sem gravar. Antes, atribuir o responsável custava outro check completo.
- **Review é trabalho em andamento.** Coluna que o workflow põe entre a primeira de andamento e a primeira de concluído (Review, QA) não gera mais `started-not-in-doing`; o agente movia o card de volta para Doing para passar (10 execuções).
- **Tier mede a tarefa, não a cerimônia.** O tamanho do diff ignora a contabilidade do engine (`.nano/cache`, `.nano/memory`…), o quadro (`trace-input.json`), os artefatos SDD que o fluxo pede (`specs/`, work items) e as cópias de contexto que o `emit` gera do `rules.md` sem edição manual. Só documento e dado saem da conta (`.md`, `.json`, `.yml`…): código ou script dentro de `specs/` ou `.nano/` conta como em qualquer lugar. Paths sensíveis seguem olhando o diff inteiro.
- **Diff da tarefa em projeto numa subpasta do repositório** usa caminhos relativos à raiz do projeto para arquivos rastreados e não rastreados (antes misturava os dois referenciais) e só vê o projeto. Os 3 `tier-underdeclared` da 1.9.2 eram desse tipo (18 arquivos, 5 de código).
- **`context:fresh` não cobra o índice de memória ainda não gerado.** As regras padrão citam `.nano/memory/index.md`, que o `memory build` gera; checkout novo sem ele reprovava o check antes de qualquer trabalho (6 a 8 execuções por versão).
- **Árvore de conteúdo e checkpoint não perdem arquivo reescrito no mesmo segundo.** A cópia do índice usada por `contentTree` e pelo checkpoint (B5) ganhava mtime novo; o git, com precisão de segundo, deixava de reler um arquivo reescrito no mesmo segundo do índice e com o mesmo tamanho, e gravava a árvore antiga. Intermitente no CI Linux (1.9.1 e 1.9.2 têm o defeito: no Linux o teste do accept falhava 3 de 20 vezes e o cenário isolado 10 de 10); a cópia agora herda os tempos do índice original (`copyIndex`). `tests/git-index-copy.test.js` reproduz o cenário real (índice e reescrita no mesmo segundo, árvore calculada no seguinte) para `contentTree` e checkpoint, e uma guarda reprova qualquer cópia de índice para `GIT_INDEX_FILE` fora do `copyIndex`.
- **Work item sem spec é recusado na criação** quando `require_spec_link` está ligado, em vez de virar `workitems:spec-link` vermelho no check.
- **Notas de fechamento depois do check não pedem outro check.** Editar o plano de execução, a DoD, a prosa da spec (`specs/<spec>/**/*.md`, fora `acceptance-criteria.md`) ou o `CHANGELOG.md` da raiz depois do check verde não dá mais `verification:state` no accept: o accept roda o trace de novo, como para marcações, e lista as notas que nenhum check viu num aviso `verification:notes` (severidade baixa). No eval de develop, 4 de 18 execuções pagavam um check completo (a suíte inteira) só por essas notas. Texto de critério, nota apagada e código ou dado em `specs/` seguem exigindo check.
- **Receipt depois de commit não roda a suíte de novo.** A chave do cache de resultados (B1, escopo `tree`) passa a ser o conteúdo que os comandos do projeto julgam: a árvore do repositório inteiro sem a contabilidade do engine, sem as marcações de critério, o quadro e as notas de fechamento, e sem o HEAD (sem git, segue o `stateId`). Antes a chave era o `stateId`, que nomeia o HEAD: commitar exatamente o que o check viu, marcar critérios ou escrever notas fazia o receipt rodar a suíte inteira outra vez (quase todo receipt do eval de develop saiu com `cached: []`). A prova de verificação e o hash de comando do Statement in-toto usam a mesma chave; a prova segue exigindo receipt do `stateId` atual. Código ou dado em `specs/`, arquivo fora do projeto numa subpasta e qualquer outro arquivo seguem mudando a chave. Comando do catálogo que leia notas, marcações ou metadado do git (mensagem de commit, branch) deve declarar `cache: false`; o CI roda sem o cache local. O resultado só é gravado se o `stateId` e o conteúdo julgado ainda nomeiam a árvore no fim do check.
- **Projeto numa subpasta do repositório: mudança fora dele invalida o accept.** A árvore de conteúdo cobre o repositório inteiro e o accept a compara mesmo quando o `stateId` (que só vê o projeto) não mudou; antes, código compartilhado de fora editado ou commitado depois do check passava no accept. Notas do próprio projeto seguem sem pedir check (o `ls-tree` das notas usava o caminho relativo ao cwd e falhava em subpasta). Contabilidade de projetos vizinhos não ignorada pelo git entra na árvore: mais checks, nunca um verde indevido.
- **Comando do catálogo que lê git não entra no cache.** Linha de comando com git ou ferramenta de release/commit (commitlint, semantic-release, release-please, standard-version, changeset, lerna) só é cacheada com `cache: true`, já que a chave deixa o HEAD de fora.
- **Status da issue é posição do card.** `state` (ou `estado`) de uma issue no `trace-input.json`, mudado depois do check verde junto da coluna ou não, não vence mais o accept: como a coluna, só o accept e o trace (que rodam de novo no accept) e o `start` (ao vivo, sem cache) o leem. Fechar errado segue reprovando (`closed-with-pending`, `stale-column`, `closed-without-change-request`), e reabrir a issue de uma milestone fechada reprova no trace (`milestone-incomplete`). No eval da 1.9.3 o agente pôs `state: doing` junto da coluna e pagou outro check completo. `files`, labels, milestone e o resto seguem exigindo check.

## [1.9.2] - 2026-11-25

### Fixed
- **Mover o card não vence o accept.** Diff em `trace-input.json` (raiz, `.nano/` ou `specs/*/`) que só muda a posição do card de uma issue (`column`, `columnHistory`, `assignees`), junto ou não da marcação de critérios, mantém o check válido (aliases de provider inclusos). Nenhum comando do check lê o card; as partes do check que leem (trace e o próprio accept) rodam de novo no accept, sem comandos nem testes: se o card movido reprova no trace (`invalid-column`, `milestone-incomplete`), o accept acusa com o gap do trace na evidência. `files`, `state` e qualquer outro campo seguem exigindo check. No eval (spec 007) a 1.9.1 ainda reprovava com `verification:state` quando o agente movia o card para Review depois do check verde; era também a causa de 3 das 15 reprovações desse tipo na 1.8.0.

## [1.9.1] - 2026-11-25

### Changed
- CI serializado (#53): `push` só em `main`, um run por PR (commit novo cancela o anterior; `main` nunca cancela) e matriz Node com `max-parallel: 1`. Os limites dos testes de tempo não mudaram.

### Fixed
- **Accept compara conteúdo, não o sha do commit.** O check completo verde grava também a árvore de conteúdo (`lastCheck.contentTree`, `git write-tree` num índice temporário dentro do git dir, sem tocar o staging do usuário), desde que nenhum comando do check tenha reescrito a árvore. Quando o `stateId` muda, o accept só reprova com `verification:state` se o conteúdo mudou: commitar exatamente o que o check viu não exige outro check. No eval (spec 007, 1.8.0) esse gap aparecia em 12 de 16 execuções depois de um check verde.
- **Marcar critério não vence o accept.** Diff que só marca critérios (`[ ]`→`[x]` em `specs/*/acceptance-criteria.md` e `.nano/work-items/*.md`; `checked`/`done`/`completed` de itens de `acceptanceCriteria` em `trace-input.json` na raiz, em `.nano/` ou em `specs/*/`) mantém o check válido. Texto do critério, comando dele, fim de linha ou qualquer outro arquivo continuam exigindo check.
- **Secret-scan não reprova arquivo do próprio engine.** Os scans de segredo, debug e injeção ignoram a contabilidade do engine na `.nano/` da raiz (`state`, `receipts`, `cache`, `usage.json`, `history.jsonl`) mesmo quando o `.gitignore` do projeto não os ignora. O hash em `.nano/state/flow.json` era lido como segredo, e o agente "corrigia" editando o `.gitignore`. `.nano/memory`, outras pastas `.nano/` e os relatórios da raiz seguem escaneados.

## [1.9.0] - 2026-11-24

### Added
- **Spec 007 C1 — ciclo de auto-evolução.** `nanoctl evolve scan` / `nano_receipt { action: "evolve" }` lê receipts, runs, falhas assinadas, memória e o `matrix.json` do eval, agrupa e ordena gaps, faz auto-inspeção e grava `.nano/evolution/digest.md` e propostas de issue com evidência e predição falsificável em `.nano/evolution/proposals/` (fora do quadro). `nanoctl evolve verify --issue <id>` confere a predição com a regra do ruído e a fitness em ordem estrita (qualidade → compliance → custo/tempo) e grava o veredito com linhagem em `.nano/evolution/variants.jsonl`; predição errada recomenda reverter (humano) e mudança no plano de controle ou no próprio ciclo sai `blocked`. `start` recusa issue de evolução sem `evidence` ou `prediction`. Bloco opcional `evolution` no `project.yml`; o agendamento é do projeto.
- **Spec 007 C2 — decomposição em DAG e integração verificada.** Issue com subtarefas no trace-input (`parent`, `files`, `dependsOn`) gera plano com dono exclusivo por arquivo, dependências do grafo de imports, detecção de ciclo e ondas limitadas pela capacidade. `nano_check { action: "integrate" }` / `nanoctl check --integrate --issue <id>` integra em ordem topológica numa branch e worktree próprias, com check dos afetados a cada merge e completo no fim; vermelho para e nomeia a subtarefa. Nunca mexe no checkout do usuário nem faz push. `check --issue <subtarefa>` acusa arquivo fora dos globs da subtarefa.
- **Spec 007 C3 — receipt verificável (1.3).** Cadeia de hash por store (`prev`, `chainStart`), Statement in-toto v1 (`intoto`), assinatura SSH opcional (`receipt.sign: ssh`, `.nano/policies/allowed_signers`) e `nanoctl receipt verify [--json]` / `nano_receipt { action: "verify" }`.
- **Spec 007 C4 — grafo de símbolos.** `nanoctl graph symbols <arquivo>`, `graph callers <arquivo>#<símbolo>` e `graph impact <arquivo>#<símbolo>` (também em `nano_inspect { target: "overview", graph }`), com `precision: "lexical"` e `fallback` quando o analyzer não tem certeza. JS/TS e Python; PHP/Go/Java respondem com o fallback de arquivo. `graph.symbol_affected` (padrão `false`) estreita o `check --affected` por símbolo quando só corpos de função mudaram.

### Changed
- `verificationProof` exige receipt encadeado numa cadeia íntegra; `require_signature` (projeto ou policy de qualidade) também exige assinatura válida e recusa resultado de cache. Depois de atualizar, rode check e receipt para iniciar a cadeia.
- Entradas do cache de check carregam um selo de conteúdo (`digest`), fixado pelos receipts em `cached[].digest`.
- `receipt migrate` encadeia as linhas convertidas e ancora arquivos só com receipts antigos.
- `graph.json` guarda os símbolos por nó (+95% de tamanho no repositório do engine); um grafo antigo é relido uma vez.

## [1.8.0] - 2026-11-24

### Added
- **Spec 007 B1 — cache de resultado por conteúdo.** Resultado verde de comando `safe` do catálogo é reaproveitado entre sessões em `.nano/cache/check-results/`, com chave por comando, linha de comando, conteúdo alcançado (`stateId`, ou o fecho do grafo dos testes afetados) e toolchain; `cached` no check e no receipt. Reverificação amostrada (`resources.cache_verify_rate`, padrão 0,1) acusa `cache:stale`. A prova de verificação só aceita chave da árvore inteira igual à atual, e rodada de CI nunca responde do cache.
- **Spec 007 B2 — mutação restrita ao diff no `accept --issue`.** Mutantes determinísticos nas linhas mudadas de JS/TS, rodados contra os testes mais específicos numa cópia temporária (nunca na árvore do projeto) e confirmados com todos os testes que alcançam o arquivo. `mutation:survivor` bloqueia na faixa `complex`; `standard` entra por opt-in em `rules.mutation.tiers`.
- **Spec 007 B3 — critérios ocultos, canários e abort.** Critério `hidden: true` roda testes de `.nano/hidden/<issue>/<critério>/` e o agente vê só id e resultado; diretório protegido por snapshot, `oracle:tamper` (`hidden-edited`) e pelo sandbox do `nano_files`. Canário que passa reprova com `oracle:canary` (só humano libera). `nano_accept { action: "abort" }` / `nanoctl accept --abort` registra que o critério só seria cumprido afrouxando o oráculo e devolve passo humano.
- **Spec 007 B4 — contexto semente no `start`.** Arquivos inteiros ranqueados pelo grafo e pelo mapa código→teste, dentro de `graph.seed_budget_tokens` (padrão 8.000), com o que ficou de fora e por quê.
- **Spec 007 B5 — checkpoint verificado.** Check verde grava `refs/nano/checkpoints/<issue>` sem tocar índice, branch ou árvore; check pior ganha passo opcional de rollback com os comandos git exatos.
- **Spec 007 B6 — DoR com ambiguidade.** `start` devolve `questions` num lote só (critério vazio, vago sem âncora, conflito com ADR…); bloqueantes deixam a issue não pronta; `answers` no trace-input limpa.
- **Spec 007 B7 — autonomia por plano.** `action_autonomy` em `.nano/permissions.yml`: plano de dados pode ser `auto`, plano de controle (CI, policies, permissões, gates, orçamentos, eval/critérios ocultos, merge/deploy, segredos, migrações, publicação) é sempre humano, imposto no código. Reparo de CI com abstenção: falha localizada no diff vira passo de reparo com teste e `arquivo:linha`; infra, ambiente, instável, fora do diff ou baixa confiança vão ao humano.
- **Spec 007 B8 — escalonamento por histórico e `model_hint`.** Assinaturas de falha em `.nano/state/failures.jsonl`: falha que já derrubou outra issue manda parar e escalar antes de `escalate_after`. Todo passo do `next` traz `model_hint` (`capable` | `efficient`), sem nomear modelo.

### Changed
- `graph impact` mantém os testes mais próximos do alvo quando corta a lista em 50.
- Descrições do `tools/list` enxugadas (8.521 bytes, limite 8.540).

### Fixed
- **Teste novo não reprova o `oracle:snapshot`.** Arquivo de teste criado depois do `start` (o que a issue pede) sai em `addedTests` e não bloqueia; config de teste nova, scripts dos comandos de teste, contrato e critérios ocultos continuam reprovando. Achado no smoke do eval.
- **Saída do `nano_check { action: "command" }` cortada nas últimas 40 linhas**, com `omittedLines` (estourava o limite do MCP).

## [1.7.0] - 2026-11-24

### Added
- **Spec 007 A1 — regras que o agente segue.** Regra nova em `rules.md`: código e testes existentes prevalecem sobre instrução desatualizada; divergiu, siga o código e reporte. Gate `context:conditional-rules` (aviso) aponta regra emitida cuja ação depende de condição escrita ("se", "quando", "caso", "if", "when") sem forma prescritiva; allowlist em `quality.yml` (`context_budget.conditional_allow`). `context:fresh` reprova comando citado nas regras que não está no catálogo.
- **Spec 007 A3 — prefixo estável da superfície MCP.** Gate `context:mcp-budget` reprova `tools/list` acima de `context_budget.mcp_bytes` (padrão 8.540 bytes). Descrições das tools no formato propósito + quando usar: `tools/list` cai de 8.620 para 8.454 bytes e é byte-idêntico entre chamadas, processos e edições. Respostas das tools serializam chaves em ordem estável, com `at`, `ms`, `durationMs`, `queuedMs` e `timeoutExtendedS` no fim.
- **Spec 007 A4 — prova amarrada ao estado da árvore.** O `check` mede `stateId` (sha256 de `HEAD` + mudanças locais em arquivos não ignorados, numa só chamada `git status`) e grava no resultado e no receipt; `verificationProof` recusa receipt de outro estado ("a árvore mudou depois do último check completo") e `accept --issue` reprova com `verification:state` quando houve edição depois do último check.
- **Spec 007 A5 — snapshot de integridade dos oráculos.** `start` grava `.nano/state/integrity.json` por issue com o hash de testes, configs de teste/coverage, scripts dos comandos de teste do catálogo, `.nano/policies/**`, `permissions.yml` e `commands.yml`, inclusive arquivos ignorados pelo git. `check --issue` e `accept --issue` reportam `oracle:snapshot` (changed/removed/added). Só override humano registrado depois do snapshot libera; o MCP recusa, e `start` de novo não reinicia o snapshot sem esse override.
- **Spec 007 A2 — custo faturado e manifesto do harness.** `receipt stats` abre com `billedCostPerAccepted` (mediana, p90, p25, p75, cv) por tipo de token com os preços de `.nano/pricing.yml` e agrupa por `{ tier, toolsHash }` (`groups`), com aviso de amostra pequena (< 5 tarefas). Receipt 1.2 ganha `harness` (engine, edição, faixa, hash do `tools/list`, hash das regras, gates) e `usage.coldCacheGaps` quando o adapter dá horário por turno (`usage.cache_ttl_seconds`, padrão 300).
- **Spec 007 A6 — aviso de orçamento.** A partir de `budget.warn_pct` (padrão 70) do orçamento da faixa, o `next` começa com "reporte progresso e decida continuar" e a CLI mostra `⚠ orçamento N%`.
- **Spec 007 A7 — autonomia medida.** Receipt com `--issue` traz `autonomy` (`humanSteps`, `unattendedMaxS`, `gateFailures`, `checks`) e `commands` com `failureClass`; `receipt stats` agrega autonomia por faixa (mediana e p90).

### Changed
- **Receipt 1.2** (aditivo sobre 1.1): `stateId`, `harness`, `autonomy`, `commands`. Receipt sem `stateId` não prova mais o estado atual; rode o check completo depois de atualizar.
- **Falha de infraestrutura separada de falha de código.** Timeout sem saída, erro de spawn, disco cheio, rede e fila do semáforo esgotada saem como `[infra]` e não contam para `escalate_after`.
- **Timeout acompanha a carga de fora do comando.** `timeout_seconds` vira o prazo base. Quando ele vence, o engine olha a janela que passou: comando pesado de outra sessão no semáforo, ou memória livre abaixo da reserva desde antes do comando começar. Com qualquer um dos dois, o comando ganha mais 25% do prazo base, até `resources.timeout_stretch_max` × o base (padrão 3; `1` desliga). Sem nenhum, vence como antes, inclusive o comando que satura a CPU sozinho: a carga do próprio comando nunca estica o prazo. CPU não entra como sinal porque a suíte, com um processo por núcleo, satura a CPU sozinha, e separar a CPU própria da de fora exigiria um retrato da árvore por janela que ainda perde os filhos de vida curta. Cada extensão aparece no progresso (`⧗ coverage: máquina carregada (1 comando(s) pesado(s) de outras sessões); prazo +150 s, teto 1800 s`), no resultado (`timeoutExtendedS`) e em `runs.jsonl` (`extendedS`). A vaga do comando pesado dura o prazo esticado. Num eval com 4 sessões em paralelo, o coverage de uma tarefa pronta reprovou por timeout só porque a máquina estava saturada.

### Fixed
- **CI mostra qual teste falhou.** `tools/test-suite.mjs` chamava `process.exit` logo depois de escrever a saída; com stdout em pipe (Linux), o resto se perdia e o TAP parava por volta do teste 330. Agora usa `process.exitCode`, e os nomes dos testes que falharam são repetidos no fim do stderr.
- **`affected` na action `command`.** `nano_check { action: "command", affected: true }` e `nanoctl commands run <nome> --affected` rodam só os testes afetados (antes, a suíte inteira) e devolvem o plano em `affected`.
- **Aceite antecipa o que falta.** `accept --issue` lista na primeira chamada os critérios não marcados (`criteria-pending`) e o que o quadro vai exigir quando o início for registrado (`board-on-start`), como aviso; antes cada gap aparecia numa chamada, cada uma rodando a suíte. Aceite que já reprova por estrutura não roda os comandos dos critérios.
- Saída do git decodificada como stream UTF-8: caractere multibyte partido entre chunks não vira caractere de substituição.
- **Timeout derruba a árvore de processos.** `child.kill` só matava o shell: a suíte e seus workers seguiam rodando, seguravam o stdout (a chamada voltava só quando eles terminavam, 1219 s depois de um timeout de 600 s) e continuavam carregando a máquina. Agora o timeout encerra a árvore inteira (`taskkill /T` no Windows, descendentes via `ps` nos demais).

## [1.6.2] - 2026-11-23

### Changed
- **Check completo ~2,3× mais rápido** (mediana de 3 rodadas: 207 s → 89 s). A suíte (`tools/test-suite.mjs`) rodava com `--test-concurrency=1` sem motivo registrado; agora roda os arquivos de teste em paralelo com `availableParallelism() - 1` processos (cada arquivo continua isolado no próprio processo). `--concurrency=N` ou `NANO_TEST_CONCURRENCY=N` ajustam; `1` volta ao modo serial; valor inválido é erro. O coverage nativo segue somando todos os processos e o limite de 80% segue reprovando.
- **Gates de política em paralelo.** Scans, governança, contexto, neutralidade e observabilidade só leem a árvore e agora rodam juntos (com a checagem de tamanho e os relatórios de capacidade), na mesma ordem de saída e sem chamada extra ao git. O check rápido (`--skip-project-commands`) cai ~26%.

### Fixed
- **`accept` roda cada comando uma vez.** Chamado direto (`nano_accept`, `nanoctl accept`), o aceite executava o `testCommandRef` de cada critério sem memo: 3 critérios apontando para `test` rodavam a suíte 3 vezes. Num eval com Opus 5.5 (spec 006 M2), isso foram 35 dos 54 min da tarefa. Agora a invocação cria o próprio memo quando o chamador (receipt, check) não passa um; o resultado é o mesmo, com uma execução por comando.

## [1.6.1] - 2026-11-22

### Added
- **Gate de workflows (`npm run workflow-gate`, também no CI).** Lint sem dependência dos arquivos de `.github/workflows`: `: ` dentro de valor sem aspas, tab na indentação e ausência de `on:`/`jobs:`. O GitHub descarta um workflow inválido sem rodar nada nem falhar check — foi assim que o `release.yml` do #25 perdeu o `workflow_dispatch`.

### Changed
- **Check ~45% mais barato.** De 11 para 6 chamadas ao git por check: os gates de tamanho e os três scans compartilham uma listagem de arquivos, o diff da tarefa sai de um `git diff --raw --numstat` só e fica no memo do check (tier do `accept` e `oracle:tamper` leem o mesmo).
- **`watch(root, onEvent, { check })` e `rankCandidates(root, options, oracle)` recebem o check por injeção** (a CLI e o `flow.js` passam `runCheck`; sem ele é erro). `assess` usa só os gates, que é o que ele lê.
- **CA-15 da spec 006 atendido:** com mudança em 1 arquivo de `src/core`, `check --affected` corta o tempo do gate de testes em 63–64% na mediana (era 33%), sem pular teste alcançado.

### Fixed
- **Release sem depender do GitHub CLI.** O `release.yml` criava a GitHub Release com `gh release create`, que não existe em todos os runners self-hosted (a v1.6.0 parou nesse passo, sem publicar nada). Agora `tools/github-release.mjs` usa a API REST via Node: confere a tag, reaproveita a release numa re-execução e substitui asset de mesmo nome. `workflow_dispatch` com `tag` libera uma tag que já existe.
- **Versão do servidor MCP.** `initialize` respondia `serverInfo.version: "1.3.0"` fixo desde a 1.3.0; agora vem do `package.json`, então o cliente sabe qual engine respondeu.

## [1.6.0] - 2026-11-21

### Added
- **Spec 006 M1 — capacidade e semáforo.** `nanoctl inspect --resources` / `nano_inspect_project { resources: true }` mede CPU (amostrada por `os.cpus()`, porque `loadavg` é zero no Windows), memória, processos de agente declarados em `resources.agent_processes` e o custo histórico por comando (`.nano/cache/runs.jsonl`), e recomenda sessões, subagents e comandos pesados com teto humano de 3–4 sessões, cota do provedor (`provider_limits`) e `OLLAMA_NUM_PARALLEL` para `local_model`. Comandos `heavy: true` (template: `test`, `coverage`, `build`, `e2e`) passam por um semáforo entre sessões e worktrees em `~/.nano/slots`, com limpeza de vaga órfã, fila com timeout e fail-open; respeitado por `parallel: true`, sem vaga para resultado reaproveitado.
- **Spec 006 M2 — contexto estável.** Gates `context:cache-stable` (data, UUID, hash, timestamp, caminho absoluto, contador em arquivo emitido), `context:budget` (`AGENTS.md`/`CLAUDE.md` ≤ 100 linhas e 12.000 bytes; skill ≤ 3 módulos) e `context:fresh` (link ou arquivo citado que não existe), com limites e allowlists em `quality.yml`. Teste de determinismo do `emit`.
- **Spec 006 M3 — grafo e testes afetados.** Imports por linguagem (JS/TS, Python, PHP, Go, Java) em `.nano/cache/graph.json` incremental por hash; consultas `deps`, `dependents`, `impact` e `map` (`nano_overview { graph }`, `nanoctl graph`); `check --affected` roda só os testes que alcançam o diff (suíte completa em config/lockfile/catálogo/policy ou arquivo fora do grafo) e o receipt afetado não é prova de verificação; `start` entrega os testes que cobrem os arquivos da issue.
- **Spec 006 M4 — memória do repositório.** `nanoctl memory build` / `nano_generate_receipt { memory: "build" }`: `.nano/memory/entries.jsonl` incremental e determinístico a partir de decisões, overrides e falhas recorrentes, `index.md` ≤ 60 linhas, entradas com arquivo removido expiram e nada vira regra emitida sem aprovação.
- **`next` estruturado e saída compacta (spec 005, Marco 1).** As tools de fluxo (`nano_start`, `nano_run_check`, `nano_accept`, `nano_generate_receipt`, `nano_doctor`) devolvem `next`: até 3 passos `{ tool, args, cli, why, fix? }` calculados por uma tabela de transição pura (`src/core/next.js`). `tool: null` é decisão humana; `[]` é concluído. O `next` respeita o gate de verificação (check rápido sem prova leva ao check completo), a faixa `trivial` pula o `accept`, e permissões negadas em `.nano/permissions.yml` viram passo humano.
- **`fix` em toda falha de gate:** 1 a 3 linhas acionáveis, arquivo e regra primeiro, sem log cru (`src/core/fixes.js`).
- **`detail: concise | full`** em `nano_run_check`, `nano_doctor`, `nano_overview` e `nano_start` (padrão `concise` no MCP, `full` na CLI). `full` preserva o payload 1.5.0; o protocolo em prosa do `start` só sai em `full`.
- **Escalonamento, orçamento e cap de CI:** depois de `escalate_after` (padrão 3) falhas seguidas do mesmo gate, o `next` traz a dica neutra de escalonamento; `ci_rounds` (padrão 2) limita rodadas de CI por issue (`--ci-round`); orçamento por faixa estourado pede humano. Estado local em `.nano/state/flow.json` (não versionado).
- **Faixas de cerimônia (spec 005, Marco 2).** Issue declara `tier: trivial | standard | complex` (campo ou label `tier:<faixa>`; ausente = `standard`). `.nano/policies/ceremony.yml` (emitido pelo `init`, proposto pelo `sync`) define passos, limites do diff, paths sensíveis, `best_of_n`, orçamento, `escalate_after` e `ci_rounds`. `trivial` = check + receipt, sem card nem critério obrigatório.
- **`tier-underdeclared`:** `accept` (e `check`/`receipt` com `--issue`) mede o diff da issue e reprova acima do limite da faixa ou em path sensível, indicando a faixa mínima. Subir a faixa (`start --tier`) é livre; rebaixar exige `nanoctl override add --issue <id> --finding tier:<faixa>`.
- **Gate `oracle:tamper`:** reprova diff que apaga ou esvazia teste, adiciona `skip`/`only`/`todo`/`xfail`, rebaixa coverage, edita `.nano/policies/**`/`permissions.yml` ou troca o comando de teste do catálogo. Só override humano por achado e issue libera; o MCP não aceita liberar achado.
- **Best-of-N:** com `best_of_n` > 1 na faixa, o `next` do `start` sugere N candidatos e `nano_rank_candidates` (`issue` conta as candidatas como tentativas).
- **Receipt 1.1 com `usage` (spec 005, Marco 3).** Adapters opt-in em `.nano/project.yml` (`usage.adapter: file | transcript-jsonl`, chaves configuráveis): tokens, turnos, tool calls, modelos e tentativas, sem conteúdo de mensagem nem caminho. Sem adapter: `usage: null` + `usageReason`, receipt segue verde. Custo só com `.nano/pricing.yml` do projeto.
- **`nanoctl receipt stats`** (`nano_generate_receipt { stats: true }`): custo, tokens, turnos, tentativas e taxa de cache por tarefa aceita, por faixa e por modelo, em mediana e p90 (nunca média). Local; nada sai da máquina.
- **Formato do receipt (spec 006, frente 5; entregue na pilha da spec 005).** Cada receipt vira uma linha compacta em `.nano/receipts/receipts.jsonl` (`receipt.layout: jsonl | dir | both` em `project.yml`, padrão `jsonl`; ~9% dos bytes da pasta). stdout/stderr no receipt cortados às últimas 40 linhas com `omittedLines` (`--detail full` guarda tudo). `decisions` do agente (`--decisions <arquivo.json>`) vão para `agent-decisions.md`. `nanoctl receipt migrate` converte pastas antigas, idempotente e sem apagar nada. Sem formato tabular/TOON.
- `--issue <id>` em `check`, `accept` e `receipt`; `accept --issue` avalia só a issue pedida.
- **Runner paralelo (spec 004).** `parallel: true` num comando composto roda os filhos diretos concorrentes e reporta **todas** as falhas; filho composto sem a flag roda em série (isola cadeias com dependência de artefato). Progresso por etapa em stderr (`▶`/`✔`/`✘`; `NANO_QUIET=1` silencia).
- `doctor.advisories` (fora do score) e itens `low`/`desempenho` no `assess`: avisam suíte rodando 2× no `check` e `check` serial com ≥3 filhos.
- `hints` em `stack-defs`, emitidos como comentário `# dica:` no catálogo. O pack `python` sugere `pytest -n auto` (pytest-xdist) e ganha gate `coverage: pytest --cov --cov-fail-under=80`.

### Changed
- **Superfície MCP consolidada (spec 005, Marco 5).** `tools/list` passa de 42 tools (overlay) para 8 de alto nível — `nano_inspect`, `nano_plan`, `nano_start`, `nano_check`, `nano_accept`, `nano_receipt`, `nano_files`, `nano_setup` — com `target`/`action` em enum curto filtrado pela oferta (13.630 → 7.846 caracteres; com a oferta da ADR 0008 a Community recebe a superfície inteira). As tools antigas continuam chamáveis como alias **até a próxima minor**; o `next` já aponta para os nomes novos. Regras e skill emitidas atualizadas (+305 caracteres, ensinando `next` e faixas).
- **Envelope MCP compacto:** resultados de tool saem em `JSON.stringify(data)` sem indentação (`nano_doctor` −47%, `nano_run_check` −97% em `concise`; medições no ExecPlan da spec 005). A saída humana da CLI não muda; a linha `Próximo:` vai para stderr.
- **`verification:proof` no check completo:** quando os comandos do projeto rodam, a própria execução é a prova; antes a primeira prova era inalcançável com `require_verification_proof` ligado.
- **`check` rápido e sem duplicação por padrão (ADR 0007 do umbrella).** Num projeto real o `nanoctl check` levava 12–19 min porque a suíte unitária rodava 3× em série: `test` e `coverage` no `check` do template, e depois o gate `min_coverage` rodava `coverage` de novo. Agora cada comando do catálogo roda **no máximo uma vez por invocação**: os gates `coverage`/`audit`/`e2e` e os `testCommandRef` do `accept` reaproveitam o resultado (inclusive falha), marcado com `reused: true` e `↺ nome (reaproveitado)` no progresso. Opt-out: `reuse_check_results: {enabled: false}` em `quality.yml`.
- **Template do catálogo:** `check` gerado com `parallel: true`, compondo `lint`, `typecheck`, `coverage`, `build` (sem `test`: `coverage` roda a mesma suíte). Catálogos existentes sem `parallel` continuam seriais.
- **Falhas agregadas:** o resultado composto traz `failed: [...]` e `commands:check` nomeia todas as etapas que falharam.
- Catálogo da própria Community: `check` paralelo com `coverage` + `static` (suíte 1×); `test`/`coverage` com timeout de 600s.

- **Edições por comprador: Community e Enterprise (ADR 0008 do umbrella).** A Community passa a ser o core inteiro para quem desenvolve e para o repositório; o Enterprise é a visão da empresa (times, velocidade de entrega, ranking de times, dados agregados). "Professional" deixa de ser edição e vira o plano de entrada do Enterprise.
  - **Oferta Community:** `spec`, `adr`, `work-item`, `trace`, `overview`, `assess`, `onboarding`, `onboarding-score`, `bench`, `doctor` completo e o restante do motor (`scope`, `observability`, `integrations`, `override`, `milestone`, `brief`, `decision`, `worktree`, `scaffold`, `baseline`, `ci`, `watch`, `change-request` local). Nada fica oculto no `help`, negado no CLI ou fora de `tools/list` na Community.
  - **`doctor` completo na Community:** maturidade em 5 níveis, histórico local (`--save`) e `--check-update`. O modo básico (`doctorScore({ basic: true })`, ADR 0004 §5) foi removido.
  - **`change-request` remoto (GitHub/GitLab/Bitbucket) é Enterprise:** na Community o pedido com provider remoto é registrado localmente em `.nano/change-requests/` com `providerFallback` e um `notice`; nenhuma chamada de rede sai.
  - **Valores de edição:** `EDITIONS = ['SHARED_CORE', 'COMMUNITY', 'ENTERPRISE']` e `OFFERINGS = ['COMMUNITY', 'ENTERPRISE']`; `PROFESSIONAL` virou `ENTERPRISE` e `ENTERPRISE_FUTURE` deixou de existir. `detectEdition` devolve `'community'` ou `'enterprise'`.
  - **Ficam no overlay (ADR 0004 §6, mantida pela ADR 0008):** packs avançados por stack — os 16 packs (laravel, cakephp, spring, django, fastapi, flask, rails, node-monorepo, nextjs, node-vue, go, rust, ruby, php-composer, java-maven, dotnet) saíram de `stack-defs.js` e entram pelo ponto de extensão `.nano/stacks.json`; a Community distribui `generic`, `node` (JS/TS) e `python`. Também ficam no overlay os papéis especializados (dev-backend, dev-frontend, integration-qa, reviewer, security; o `init` da Community instala só o papel genérico `developer`), as policies organizacionais, o Intelligence MCP e a skill `nanoai-flow-intelligence`.

### Changed
- **CLI carrega módulos por subcomando.** `src/cli/main.js` mantém estáticos só argumentos, edição e help; o resto entra por `import('...')` literal (`src/cli/modules.js`), que o grafo segue como aresta. `help`/`--help` caem de ~200 ms para ~107 ms por execução.
- **Help antes do despachante.** `bin/nanoctl.js` responde `nanoctl`, `help [cmd]` e `<cmd> --help|-h` por `src/cli/help.js` (só leitura) antes de carregar a CLI: help sem efeito colateral por construção.
- **Gates separados do `check`.** `src/core/gates.js` (`runGates`, `createBaseline`) tem os gates estáticos, de policy, governança e execução; `runCheck` (`checks.js`) compõe capacidades (doctor, oracle, trace, accept, observability) + gates + `--affected`, com o mesmo resultado e a mesma ordem. Teste de um gate não importa mais doctor/accept/trace.
- **Receipt registra o check que recebe.** `generateReceipt` exige `options.check` e não roda check; `flow.receiptFlow` e o runtime rodam `receiptCheck` antes. O fecho de imports do `receipt.js` cai de 66 para 10 arquivos do core.
- **Grafo:** um literal que só nomeia um arquivo de teste (`'tests/x.test.js'`) deixa de ser aresta; import real de teste continua contando.
- **Linha do `receipts.jsonl` guarda 20 linhas da saída de comando que falhou** (a pasta guarda 40): receipt com falha e stdout longo fica em 17,8% dos bytes da pasta (CA-22, era 21,8%).
- `receipt.layout` (nome da spec) passa a valer junto com `receipts.layout`; `receipts.layout` vence se os dois existirem.
- CI da Community roda a suíte com coverage (80% linhas/branches/funções) numa execução só.
- **`check --affected` seleciona menos testes (spec 006, CA-15 parcial).** Com as mudanças acima e testes de unidade importando só o módulo testado, 31–34 dos 113 arquivos de `src/core` cortam ≥ 60% do tempo de testes (antes: 1 de 103); mediana de 29–38% (antes: 25%).

### Deprecated
- `NANOAI_EDITION=professional` continua aceito como `enterprise` por uma versão minor; use `NANOAI_EDITION=enterprise`. A config do overlay segue em `.nano-pro/config.json`.

### Deprecated
- Nomes antigos das tools MCP (`nano_run_check`, `nano_generate_receipt`, `nano_list_commands`, … 42 no total): seguem funcionando como alias da superfície consolidada nesta minor e saem na seguinte.

### Fixed
- **`nanoctl graph ...` quebrava** com `ReferenceError: rest is not defined`.
- **Runtime `POST /receipt` aceitava `check` no corpo** e gravava o resultado enviado pelo cliente HTTP; agora o servidor sempre roda o check e ignora o do corpo.
- **Incorporação da linha `nano-flow` (ADR 0008 §7 do umbrella).** Correções que só existiam na linha congelada `jeanstayne/nano-flow`:
  - **stop-gate respeita `stop_hook_active`.** Num Stop já bloqueado uma vez, o hook libera (exit 0) em vez de travar o host em loop quando o vermelho depende de decisão humana. Só o booleano literal `true` libera; stdin vazio, inválido ou ausente preserva o bloqueio. Teste de drift garante que `.nano/hooks/stop-gate.mjs` é idêntico ao template do gerador (independente de CRLF/LF).
  - **`exclude:` no `quality.yml`** para artefato de build **versionado** (bundle que o deploy consome sem rodar o empacotador), o caso que o `.gitignore` não cobre. Gates de tamanho e os scans de segredo, debug e injeção honram a mesma exclusão (`src/core/sources.js`).
  - **Identidade estável da violação de função:** a assinatura passa a ser `function:<arquivo>:<nome>` em vez de `:<linha>`, então inserir linhas acima de uma função baselinada não ressuscita a violação. Baselines antigos (por linha) continuam reconhecidos via `legacy`; função anônima continua na linha.
  - Sem equivalente a portar: o filtro por `.gitignore` e submódulo já vive em `listFiles` (`git ls-files`, sem escrita em stdin, então o crash de `gitQuery` coberto por `git-query-stdin` não existe aqui) e o fallback de `fs.watch` por diretório era para Node 18, abaixo do `engines: >=20` desta linha.
- **`--help`/`-h` em qualquer subcomando é sem efeitos colaterais (D65).** O parser não conhecia `--help`: `nanoctl emit --help` executava um `emit` real e criava `CLAUDE.md`/`AGENTS.md` em subdiretórios do projeto; `watch`, `mcp` e `runtime start` subiam processos. Agora `--help`/`-h` é uma regra única do parser — nunca consumida como valor de outra flag — e o dispatcher imprime o help do subcomando (ou o global) e sai com 0 antes de despachar qualquer comando ou do gate de edição. Teste table-driven cobre todo subcomando registrado com snapshot do filesystem antes/depois.
- **Timeout não é mais re-executado.** `runShell` tratava um comando que estourou o timeout como falha transitória quando a saída continha "access is denied"/"permission denied" — o que a própria suíte imprime nos testes de retry — e o rodava até 3× o timeout. Timeout agora devolve na primeira tentativa.

### Notes
- Nenhum módulo de `src/core` saiu: o motor de stacks, de papéis e o `doctorScore` completo continuam no core compartilhado. Mudou a **oferta**, não a arquitetura.

## [1.5.0] - 2026-07-21

### Added
- **Separação de edição por superfície (hard split).** A Community expõe apenas a oferta Community; comandos Professional (`overview`, `assess`, `trace`, `bench`, `scope`, `observability`, `integrations`, `change-request`, `override`, `spec`, `adr`, …) ficam ocultos no `help`, negam no CLI e não aparecem em `tools/list` do MCP. Habilitados quando o overlay Professional está instalado (`.nano-pro/config.json`) ou `NANOAI_EDITION=professional`.
- `src/core/edition.js` (`detectEdition`) e helpers `offeringForCli`/`offeringForTool` em `capabilities.js`; `renderHelp(edition)`.

### Notes
- Os motores (`scope`/`neutrality`/`observability`) permanecem no core (usados pelo `check`); o gate é só na **superfície** (CLI/MCP/help), não uma trava de licença — o código continua aberto (Apache-2.0).

## [1.4.1] - 2026-07-21

### Added
- Publicação como **package privado** no **GitHub Packages**: `@nanoai-tecnologia/nano-flow` (o release workflow roda `npm publish` no `npm.pkg.github.com`).

### Changed
- Nome do pacote passa a ter escopo da org: `@nanoai-tecnologia/nano-flow`. `bin` `nanoctl`/`nano-flow` mantidos.

## [1.4.0] - 2026-07-21

### Added
- Licença **Apache-2.0** (`LICENSE` + `NOTICE`).
- Pipeline de **release público** (`.github/workflows/release.yml`): tag `vX.Y.Z` → testes → gates → `npm pack` → checksums SHA-256 → GitHub Release.

### Changed
- Repositório enxuto: artefatos gerados (`ACCEPTANCE`/`TRACE`/`START`/`OVERVIEW`/`ONBOARDING`) e projeções de IDE deixam de ser versionados (regeneráveis via `nanoctl`/`emit`).

### Fixed
- Parser YAML (`scalar`) só remove aspas quando o valor é totalmente citado (início e fim com a mesma aspa). Antes, uma aspa solta no fim era removida, quebrando comandos com aspas internas (ex.: `node -e "…"`) — o que causava classificação errada de timeout em Linux.

### Requirements
- **Node.js ≥ 20** (o `watch` usa `fs.watch` recursivo, indisponível no Node 18 em Linux). CI roda em Node 20 e 22.

## [1.3.0] - 2026-07-17

- Kernel funcional, zero-token, local-first, MCP-first: neutralidade verificável, observabilidade declarativa, rastreabilidade, aceite no-bypass, receipts portáteis, adapters opt-in e segurança de paths.
