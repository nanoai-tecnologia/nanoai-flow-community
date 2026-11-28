# Onda B — verificação: B1, B2 e B5

Requisitos e critérios de aceite dos itens de verificação da onda B. Mesmo estilo de `requirements.md` e `acceptance-criteria.md`; a consolidação nos arquivos da spec é posterior.

## Evidência (do `execution-plan.md`)

| Item | Evidência | O que ela pede do engine |
|---|---|---|
| B1 cache de check por conteúdo | agentes rodam testes 8,8× por tarefa e proibir muda o resultado em só 1,25 pp ([2606.26978](https://arxiv.org/abs/2606.26978)); 27% dos projetos de CI têm cache velho ([2601.19146](https://arxiv.org/abs/2601.19146)) | repetir o mesmo check no mesmo conteúdo não deve custar uma suíte; cache só vale com chave por conteúdo e reverificação amostrada |
| B2 mutação no diff | 19,7% dos patches "resolvidos" são rejeitados por testes mais fortes ([2603.00520](https://arxiv.org/abs/2603.00520)); 77% das instâncias têm variante sobrevivente ([2604.01518](https://arxiv.org/abs/2604.01518)) | o verde dos testes do diff precisa provar que os testes enxergam a mudança |
| B5 checkpoint + rollback | a correção cai de 0,820 para 0,673 da 1ª para a 2ª revisão ([2607.24604](https://arxiv.org/abs/2607.24604)) | depois de um verde, piorar deve oferecer a volta ao melhor estado verificado |

## Funcionais

### B1 — cache de resultado de check por conteúdo

- **RF-B1-1** Todo comando de catálogo folha executado pelo runner (check, gates, `commands run`, `accept`) consulta um cache de resultado em `.nano/cache/check-results/` (fora do git). A chave é `sha256` de: nome do comando, linha de comando, identidade do conteúdo que o comando alcança e identidade da toolchain.
- **RF-B1-2** Identidade do conteúdo: no modo completo (e em todo comando que não seja o subconjunto afetado), o `stateId` inteiro (RF-A4-1) — escopo `tree`. No modo afetado, o grafo limita o alcance: commit da base, lista de testes e hash do conteúdo de cada arquivo mudado contra a base que está no fecho de imports desses testes ou fora do grafo — escopo `graph`. Arquivos do grafo fora do fecho não entram.
- **RF-B1-3** Identidade da toolchain: versão do Node, plataforma, arquitetura, hash dos lockfiles presentes na raiz e as variáveis `NODE_ENV`, `NODE_OPTIONS`, `CI` e `TZ`.
- **RF-B1-4** Resultado verde com chave idêntica é reaproveitado sem executar e marcado `cached: { key, at, scope }` no resultado do comando; o resultado do check lista os reaproveitados em `cached` e o receipt grava a mesma lista. Resultado vermelho nunca é gravado nem reaproveitado. A invalidação é só pela chave (sem TTL).
- **RF-B1-5** Só entra no cache comando `safe: true` (não destrutivo, sem aprovação), fora de repositório git nunca (sem `stateId`). `cache: false` no catálogo desliga por comando; `audit` fica fora por padrão (o oráculo dele é externo à árvore). `resources.check_cache: false` em `.nano/project.yml` desliga tudo.
- **RF-B1-6** Um resultado só é gravado se a árvore não mudou durante a execução (`stateId` antes = depois); um comando que escreve na árvore não deixa resultado no cache.
- **RF-B1-7** Reverificação amostrada: com taxa `resources.cache_verify_rate` (padrão 0,1), um acerto é reexecutado de forma determinística por chave e número de reúsos. Se o resultado reexecutado diverge do gravado, o check traz o aviso `cache:stale` (comando, chave, data do gravado), o resultado novo vale e a entrada é apagada.
- **RF-B1-8** `verificationProof` só aceita resultado em cache no receipt quando cada entrada tem escopo `tree` e a chave é igual à chave completa recalculada para a árvore e a toolchain atuais; caso contrário, recusa com motivo explícito.

### B2 — mutação restrita ao diff no `accept`

- **RF-B2-1** `accept --issue` (nas faixas de `rules.mutation.tiers`: `complex` por padrão, `standard` por opt-in) gera mutantes determinísticos só em linhas mudadas do diff da issue, em código-fonte JS/TS ou Python que não é teste: inverte comparação (`===`/`!==`, `<`/`>=`…), troca booleano (`true`/`false`, `&&`/`||`; em Python `True`/`False`, `and`/`or`), troca aritmético (`+`/`-`, `*`/`/`), descarta valor de `return` (`undefined`/`None`) e nega condição de `if` (`!(c)`/`not (c)`, também `elif`). Nunca dentro de string, comentário, template ou regex; em Python `**`, `//`, `->`, `:=` e atribuição composta nunca viram operador mutável. Cada linguagem é um módulo com a mesma interface (`mutation-js.js`, `mutation-python.js`); os operadores são compartilhados. Os testes rodam sem cache de bytecode (`PYTHONDONTWRITEBYTECODE=1`), para um `.pyc` velho nunca esconder um mutante. O sinal unário é decidido pelo caractere de código anterior (comentário pulado). A expressão `{…}` de f-string não sofre mutação.
- **RF-B2-1a** Só falha de teste mata. Antes de rodar, o mutante passa por checagem de sintaxe (`node --check` em `.js/.mjs/.cjs`, `compile` do Python); o que não compila sai como `invalid`. Timeout próprio sai como `timeout`; erro antes de qualquer asserção (import, sintaxe, spawn) como `error`; e se, depois das mortes de um arquivo, os testes dele sem mutação falham, essas mortes saem como `unstable`. Os quatro ficam fora do placar (`tested` = mortos + sobreviventes) e aparecem contados no relatório; sem morto nem sobrevivente o status é `inconclusive`. Limite: uma falha intermitente que só aparece uma vez, num mutante, ainda conta como morte. A cópia que falha ao ser montada se desfaz sozinha, e links de dependência (junction incluída) saem antes de qualquer remoção recursiva; link que não sai mantém a cópia no disco.
- **RF-B2-2** No máximo `rules.mutation.max_mutants` (padrão 20) por aceite, escolhidos em rodízio por linha (espalha antes de aprofundar), em ordem estável.
- **RF-B2-3** Cada mutante roda só os testes que alcançam o arquivo pelo grafo, com o `affected_command` do catálogo: primeiro os `rules.mutation.max_tests` (padrão 8) mais específicos ao arquivo (ordem do grafo), para um arquivo central não rodar a suíte inteira por mutante. Um sobrevivente desse corte roda de novo contra todos os testes que alcançam o arquivo antes de contar; sem orçamento para isso, sai `unconfirmed: true`. Mutante sem teste que o alcance conta como sobrevivente (`tests: 0`).
- **RF-B2-4** Os mutantes rodam numa cópia temporária da árvore (arquivos rastreados e não ignorados; diretórios ignorados do topo, como `node_modules`, entram por link). A árvore do usuário nunca recebe um mutante: o `stateId` antes e depois é comparado e uma diferença sai como aviso `mutation:tree`. A cópia é apagada no fim, mesmo com erro.
- **RF-B2-5** Antes dos mutantes de cada arquivo, os testes dele rodam uma vez sem mutação na cópia; vermelho ali pula os mutantes daquele arquivo (`baselineRed`), porque não é culpa do diff; todos vermelhos pulam a mutação com motivo. A cópia é um repositório git próprio (um snapshot), para testes que consultam o git do projeto.
- **RF-B2-6** Orçamento `rules.mutation.budget_seconds` (padrão 120): passado o orçamento, nenhum mutante novo começa e o relatório sai `partial: true` com quantos rodaram.
- **RF-B2-7** Sobreviventes saem como gap `mutation:survivor` com `arquivo:linha` e operador: `medium` (aviso) na faixa `standard` quando ela está em `tiers`, `blocker` na `complex` quando há sobrevivente confirmado (só `unconfirmed` fica `medium`). O relatório `mutation` (status, mutantes, mortos, sobreviventes, parcial, duração) vai no resultado do `accept`.
- **RF-B2-8** `rules.mutation.enabled: false` em `quality.yml` desliga; sem `affected_command` no catálogo, a mutação é pulada com motivo. O `accept` que já falha por estrutura ou critério não roda mutação.

### B5 — checkpoint verificado com rollback

- **RF-B5-1** Depois de cada check verde de uma issue que rodou comandos do projeto (inclusive o check do receipt), o engine grava o checkpoint: `stateId`, commit e ref `refs/nano/checkpoints/<issue>`, criados com índice temporário + `write-tree` + `commit-tree`, sem tocar o índice, a branch nem a árvore do usuário. Arquivos não rastreados e não ignorados entram; a contabilidade do engine não.
- **RF-B5-2** Um check posterior da mesma issue que piora (falha de código em algum gate) num estado diferente do checkpoint faz o `next` oferecer o rollback: passo `tool: null`, `optional: true`, com o comando `git` exato para inspecionar e restaurar. O engine nunca aplica; o passo vem depois do passo principal e não conta como ida ao humano.
- **RF-B5-3** O receipt da issue grava `checkpoint` (`stateId`, `ref`, `commit`, `at`).
- **RF-B5-4** O checkpoint não é prova: depois de um rollback, o `accept` continua exigindo um check do estado atual (RF-A4-3); esse check reaproveita o cache do B1 quando o conteúdo voltou a ser o do checkpoint.

## Configuração (padrões no código)

| Arquivo | Chave | Padrão | Requisito |
|---|---|---|---|
| `.nano/project.yml` | `resources.check_cache` | `true` | RF-B1-5 |
| `.nano/project.yml` | `resources.cache_verify_rate` | `0.1` | RF-B1-7 |
| `.nano/commands.yml` | `<comando>.cache` | `true` (`audit`: `false`) | RF-B1-5 |
| `.nano/policies/quality.yml` | `rules.mutation.enabled` | `true` | RF-B2-8 |
| `.nano/policies/quality.yml` | `rules.mutation.max_mutants` | `20` | RF-B2-2 |
| `.nano/policies/quality.yml` | `rules.mutation.max_tests` | `8` | RF-B2-3 |
| `.nano/policies/quality.yml` | `rules.mutation.budget_seconds` | `120` | RF-B2-6 |

## Não funcionais

- **RNF-B-1** Nenhuma dependência nova; nenhuma tool MCP nova e nenhum parâmetro novo (orçamento de `tools/list`).
- **RNF-B-2** Acerto de cache responde em menos de 10% do tempo da execução que ele substitui num check do próprio repositório.
- **RNF-B-3** Checkpoint em até 1 s num repositório limpo do tamanho da Community.
- **RNF-B-4** Campos novos do receipt (`cached`, `checkpoint`) são aditivos; versão do receipt continua 1.2.

## Critérios de aceite

### B1

- [x] CA-B1-1 Dois checks seguidos sem mudança: o segundo não executa o comando (marcador do comando não aparece) e traz `cached: { key, at }` no resultado e no receipt.
- [x] CA-B1-2 Resultado vermelho não é gravado: o segundo check executa de novo.
- [x] CA-B1-3 Mudar um arquivo rastreado, a linha de comando ou a toolchain muda a chave e executa de novo; voltar ao conteúdo volta a acertar.
- [x] CA-B1-4 No modo afetado, editar arquivo do grafo fora do fecho dos testes mantém a chave; editar arquivo do fecho muda.
- [x] CA-B1-5 Comando sem `safe: true`, com `cache: false`, `audit`, fora do git ou com `resources.check_cache: false` nunca é gravado.
- [x] CA-B1-6 Com `cache_verify_rate: 1`, um acerto é reexecutado; resultado divergente traz `cache:stale` e apaga a entrada. A amostragem é determinística.
- [x] CA-B1-7 `verificationProof` aceita receipt com resultado em cache de chave completa igual à atual e recusa chave diferente (outra toolchain) ou escopo `graph`.
- [x] CA-B1-8 Comando que escreve na árvore durante a execução não grava resultado.

### B2

- [x] CA-B2-1 Operadores geram os mutantes esperados só em código (string, comentário, template e regex intocados) e só nas linhas mudadas.
- [x] CA-B2-2 Teste fraco deixa sobrevivente com `arquivo:linha` e operador: `medium` na faixa `standard` (opt-in em `tiers`), `blocker` na `complex`; teste forte mata todos e não gera gap; sobrevivente do corte `max_tests` morto por outro teste na confirmação não conta; não confirmado só avisa.
- [x] CA-B2-3 A árvore do usuário fica intacta: `stateId` igual antes e depois, e nenhum mutante no disco do projeto.
- [x] CA-B2-4 Limite de mutantes respeitado em rodízio por linha; orçamento estourado gera relatório parcial.
- [x] CA-B2-5 `rules.mutation.enabled: false`, catálogo sem `affected_command`, faixa `trivial` e baseline vermelho pulam com motivo.

### B5

- [x] CA-B5-1 Check verde grava `refs/nano/checkpoints/<issue>` com a árvore verificada (inclui arquivo não rastreado) sem mudar índice, branch nem `git status`.
- [x] CA-B5-2 Check vermelho depois do verde, em outro estado: `next` traz o passo de rollback com o comando `git` exato, opcional e depois do passo principal; check vermelho sem checkpoint não traz.
- [x] CA-B5-3 Receipt da issue traz `checkpoint`.
- [x] CA-B5-4 Depois do rollback, `accept` exige check (`verification:state`); o check seguinte acerta o cache e libera o aceite.
