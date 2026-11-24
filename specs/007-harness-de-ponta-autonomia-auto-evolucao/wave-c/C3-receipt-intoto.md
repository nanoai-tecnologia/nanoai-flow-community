# Onda C — C3: receipt verificável (in-toto + cadeia de hash)

Requisitos e critérios de aceite do item C3 da onda C. Mesmo estilo de `requirements.md`, `acceptance-criteria.md` e `wave-b/`; a consolidação nos arquivos da spec é posterior.

## Evidência (do `execution-plan.md`)

| Item | Evidência | O que ela pede do engine |
|---|---|---|
| C3 receipt in-toto | [Agentic Process Evidence, 2610.40071](https://arxiv.org/abs/2610.40071): atestação assinada no estilo in-toto que liga a sessão do agente ao commit | a evidência de "pronto" precisa ser verificável fora do processo que a escreveu: ligada à árvore git, com histórico que não se edita sem deixar rastro e, quando houver chave, com autoria |

## Problema

`.nano/receipts/receipts.jsonl` e `.nano/cache/check-results/` são arquivos comuns que o agente pode escrever. Uma linha de receipt verde forjada, ou uma entrada de cache com a chave certa, passa no `verificationProof`. O C3 torna a evidência verificável.

## Modelo de ameaça (o que o C3 garante e o que não garante)

- **Sem segredo (padrão):** um agente local com shell pode recalcular qualquer hash. A cadeia **detecta** edição, remoção ou inserção no meio do histórico, linhas inconsistentes (linha sem cadeia depois do início da cadeia, linha ilegível) e forja ingênua (linha escrita à mão sem os campos da cadeia). Ela **não impede** que um agente que leu o código do engine acrescente no fim uma linha nova com `prev` correto.
- **Com assinatura (`receipt.sign: ssh`):** a assinatura acrescenta autoria: só quem tem acesso à chave privada assina. Vale tanto quanto a guarda da chave (chave com senha em `ssh-agent`, chave FIDO `-sk` com toque, chave fora do alcance do agente) e do arquivo de signatários permitidos (`.nano/policies/allowed_signers`, de dono humano).
- **Cache (B1):** decisão abaixo (RF-C3-8).

## Funcionais

- **RF-C3-1** Cada receipt grava uma declaração in-toto Statement v1 reconstruível: `_type: https://in-toto.io/Statement/v1`, `subject: [{ name: <projeto>, digest: { gitTree: <tree de HEAD>, nanoStateId: <stateId sem prefixo> } }]`, `predicateType: https://nanoai.com.br/nano-engine/receipt/v1` e `predicate` com o resultado dos gates, os hashes de comando (nome → chave de conteúdo, que já resume linha de comando, conteúdo e toolchain), `stateId`, manifesto do harness e hash do snapshot do oráculo da issue. A linha guarda só o que não se reconstrói (`intoto: { tree, commands, oracle }`); o resto vem dos campos do próprio receipt (`receiptStatement`).
- **RF-C3-2** Cadeia de hash: toda linha de `receipts.jsonl` tem `prev` = `sha256` dos bytes da linha anterior (gênese: `null`). No layout `dir`/`both` cada `summary.json` tem `prev` = `sha256` do `summary.json` anterior (ordem de `receiptId`): cada armazenamento é uma cadeia própria. A escrita é serializada por trava, para duas gravações simultâneas não bifurcarem a cadeia.
- **RF-C3-3** `nanoctl receipt verify [--json]` (MCP: `nano_receipt` com `action: "verify"`) percorre as cadeias offline e informa o primeiro elo quebrado (armazenamento, posição, `receiptId`, motivo) e, com signatários configurados, a validade de cada assinatura. Sai com código 1 quando algo falha.
- **RF-C3-4** Assinatura opcional: `receipt.sign: ssh` em `.nano/project.yml` assina os bytes do registro (a linha, ou o `summary.json` no layout `dir`) com `ssh-keygen -Y sign -n nano-receipt`, chave em `receipt.key` ou `NANO_RECEIPT_KEY`. A assinatura destacada fica em `.nano/receipts/sig/<receiptId>.sig`. A verificação usa `ssh-keygen -Y find-principals` + `-Y verify` com `.nano/policies/allowed_signers`. Sem rede. O engine nunca gera nem guarda chave privada e nunca põe material de chave no receipt. Falha ao assinar não impede o receipt: ele sai sem assinatura, com o motivo no resultado.
- **RF-C3-5** `verificationProof` (e, por ele, o `accept` e o `next` com `require_verification_proof`) exige que o último receipt esteja numa cadeia íntegra até ele e que ele próprio tenha cadeia (receipt 1.3). Cadeia quebrada reprova com o motivo e o passo humano (inspecionar com `nanoctl receipt verify`, arquivar o histórico adulterado e gerar um receipt novo).
- **RF-C3-6** Com `receipt.require_signature: true` (em `.nano/project.yml`) ou `rules.require_verification_proof.require_signature: true` (em `quality.yml`, de dono humano), a prova também exige assinatura válida do último receipt por um signatário permitido.
- **RF-C3-7** Migração sem reescrever histórico: linhas 1.2 sem cadeia continuam legíveis. A primeira linha encadeada depois delas carrega `chainStart: { lines, digest }` (quantas linhas legadas e o `sha256` de todos os bytes delas) e `prev` da última legada. `nanoctl receipt migrate` converte pastas em linhas já encadeadas e, se o arquivo só tem linhas legadas, acrescenta um marcador `chainStart` (linha sem `receiptId`, ignorada pelos leitores). Linha sem cadeia depois do início da cadeia é elo quebrado, nunca um novo começo silencioso.
- **RF-C3-8** Cache (B1), decisão: **ligado à cadeia de receipts, sem MAC do engine.** Um MAC exige um segredo que o agente não leia; sem segredo, qualquer chave que o engine lê o agente também lê, e o MAC seria teatro. Em vez disso: (a) cada entrada grava `digest` do seu conteúdo e uma entrada cujo `digest` não confere é ignorada (reexecuta); (b) o receipt que reaproveita uma entrada grava esse `digest` em `cached[]`, dentro da linha encadeada (e assinada, se houver); (c) `verificationProof` recusa quando a entrada em que o receipt se apoiou sumiu ou mudou; (d) no modo estrito (RF-C3-6) resultado em cache não prova nada: o check do receipt roda sem cache e um receipt com `cached` reprova, porque uma entrada forjada geraria um receipt legitimamente assinado pelo engine.
- **RF-C3-9** Receipt passa a `schemaVersion: "1.3"` (aditivo sobre 1.2: `prev`, `chainStart`, `intoto`, `cached[].digest`), em código e em `schemas/receipt.schema.json`.

## Não funcionais

- **RNF-C3-1** A linha continua ≤ 20% dos bytes do receipt em pasta (spec 006, CA-22).
- **RNF-C3-2** Nenhuma dependência nova; `ssh-keygen` só quando a assinatura está configurada. Nenhuma tool MCP nova nem parâmetro novo: um valor a mais no enum `action` de `nano_receipt`, dentro do orçamento de `tools/list` (`context:mcp-budget`, 8.540 bytes).
- **RNF-C3-3** Sem segredo no repositório: nenhum arquivo de chave privada é criado ou copiado pelo engine.

## Configuração (padrões no código)

| Arquivo | Chave | Padrão | Requisito |
|---|---|---|---|
| `.nano/project.yml` | `receipt.sign` | ausente (sem assinatura) | RF-C3-4 |
| `.nano/project.yml` | `receipt.key` (ou env `NANO_RECEIPT_KEY`) | ausente | RF-C3-4 |
| `.nano/project.yml` | `receipt.require_signature` | `false` | RF-C3-6 |
| `.nano/policies/quality.yml` | `rules.require_verification_proof.require_signature` | `false` | RF-C3-6 |
| `.nano/policies/allowed_signers` | formato `allowed_signers` do OpenSSH | ausente | RF-C3-4 |

## Critérios de aceite

- [x] **CA-C3-1** Um receipt gerado tem `schemaVersion: "1.3"` e `receiptStatement` devolve um Statement v1 com `_type`, `subject[0].digest.gitTree` igual a `git rev-parse HEAD^{tree}`, `nanoStateId` igual ao `stateId`, `predicateType` do engine e `predicate` com gates, hashes de comando, `stateId`, harness e hash do snapshot do oráculo. (RF-C3-1)
- [x] **CA-C3-2** A primeira linha tem `prev: null`; cada linha seguinte tem `prev` igual ao `sha256` da anterior; `receipt verify` aprova a cadeia. (RF-C3-2, RF-C3-3)
- [x] **CA-C3-3** Editar uma linha do meio (status vermelho → verde) faz `receipt verify` apontar o elo seguinte como quebrado, com posição e `receiptId`, e `verificationProof` reprovar com o passo humano. (RF-C3-3, RF-C3-5)
- [x] **CA-C3-4** Uma linha verde forjada sem cadeia acrescentada no fim é recusada pelo `verificationProof`; remover uma linha do meio quebra a cadeia. (RF-C3-5)
- [x] **CA-C3-5** Layout `dir` também encadeia (`summary.json`), e a mesma sequência dá a mesma prova em `dir` e `jsonl` (spec 006, CA-30, continua verde). (RF-C3-2)
- [x] **CA-C3-6** Com `receipt.sign: ssh` e chave descartável, o receipt grava `.nano/receipts/sig/<id>.sig`, nada de chave entra na linha, `receipt verify` valida com `allowed_signers`; uma assinatura de outra chave ou de outro conteúdo é inválida. Sem `ssh-keygen`, o teste é pulado com motivo. (RF-C3-4)
- [x] **CA-C3-7** Com `require_signature`, a prova reprova sem assinatura e aprova com assinatura válida; o check do receipt roda sem cache e um receipt com `cached` reprova. (RF-C3-6, RF-C3-8)
- [x] **CA-C3-8** Arquivo com linhas 1.2 sem cadeia: o próximo receipt grava `chainStart` com contagem e `digest` das legadas; `receipt migrate` acrescenta o marcador num arquivo só legado sem reescrever nenhuma linha; editar uma linha legada depois do marcador quebra a cadeia. (RF-C3-7)
- [x] **CA-C3-9** Entrada de cache adulterada (resultado trocado sem recalcular `digest`) é ignorada; receipt com `cached[].digest` cuja entrada mudou ou sumiu reprova a prova. (RF-C3-8)
- [x] **CA-C3-10** `nano_receipt` com `action: "verify"` responde pelo MCP e `tools/list` fica dentro de `context:mcp-budget`. (RF-C3-3, RNF-C3-2)
- [x] **CA-C3-11** A linha continua ≤ 20% da pasta (CA-22 da spec 006 verde). (RNF-C3-1)
