# Onda C — C4: grafo de símbolos com leitura de arquivo como fallback

Requisitos do item C4 da spec 007: o grafo de imports (spec 006, RF-15..RF-20b) ganha um nível de símbolo — o que cada arquivo declara no topo, o que importa por nome e onde usa cada nome importado — para responder "quem chama esta função" e "que testes alcançam esta função" com menos leitura de arquivo. Mesmo estilo de `wave-b/`; a consolidação nos arquivos da spec é do mantenedor.

## Evidência

| Fonte | O que sustenta |
|---|---|
| [Codebase-Memory, 2603.27277](https://arxiv.org/abs/2603.27277) | grafo de código: ~10× menos tokens e 2,1× menos chamadas de tool, mas qualidade de resposta 83% contra 92% da exploração por arquivo — por isso toda resposta aponta os arquivos a ler quando não tem certeza |
| [Agent Retrieval Bench, 2607.24882](https://arxiv.org/abs/2607.24882) | 27–35% das trajetórias sem nenhum arquivo certo: achar o chamador certo vale mais que resumir o arquivo |
| [Harness Engineering, 2609.00006](https://arxiv.org/abs/2609.00006) | recuperação determinística, sem embeddings |

## Funcionais

### Extração (analyzers)

- **RF-C4-1** JS/TS (`.js .mjs .cjs .ts .tsx .jsx`): o analyzer extrai, ignorando comentários, strings, templates e regex:
  - símbolos de topo — `function`, `class`, `const/let/var` (arrow ou `function` contam como função) e `export default` — com `line` e `end` (faixa de linhas) e `exported`;
  - imports por nome: `import { a as b }`, default, namespace (`* as m`), `const { a: b } = require('./x')` e `const m = require('./x')`;
  - re-exports: `export { a as b } from`, `export * from` e `export { b }` de um nome importado;
  - as linhas em que cada nome importado é referenciado (`b`, ou `m.a` para namespace), sem contar a própria declaração do import.
- **RF-C4-2** Python: `def`, `class` e atribuição de topo com faixa por indentação; `exported` = nome sem `_` (ou listado em `__all__`); `from x import a as b`, `import x.y as z` (referências `z.a`); um `__init__.py` re-exporta o que importa.
- **RF-C4-2a** Go, Java e PHP (extratores no mesmo formato, `precision: "lexical"`): Go — `func`, método como `Tipo.Método` (exportado pelo tipo receptor), `type`, `var`/`const` de topo, exportado = maiúscula; import liga o nome do pacote (ou alias) e registra `pkg.Nome`; import com `.` é dúvida. Java — tipos de topo e seus membros (`Classe.membro`: métodos, campos, tipos internos), exportado = não `private`; `import a.b.C` registra `C.membro` e `C`; `import static a.b.C.m` registra `m` (e passa a ser aresta do grafo de arquivos); curinga é dúvida; `C` usado inteiro (`new C()`, tipo) vira `instance-use`. PHP — funções e classes de topo com métodos e constantes; `use A\B\C [as D]`, listas e grupos (`use A\{B, C as D}`) como no Java (`C::m`); `use function`/`use const` não apontam arquivo e viram dúvida; `require`/`include` traz nomes sem qualificação e vira dúvida. Go também lê `var ( … )`, `const ( … )` e `type ( … )`; Java aceita anotação antes do membro na mesma linha. Linguagem fora dessas segue respondendo `supported: false` com o fallback de arquivo.
- **RF-C4-2b** CommonJS: `module.exports = { a, b: c, d() {} }`, `module.exports = nome` (vira `default`) e `exports.x = …`/`module.exports.x = …` dizem o que sai do módulo; as linhas de alias da lista não contam como uso local. Qualquer outra forma (chave computada, spread, `Object.assign`, expressão) mantém a dúvida `commonjs-exports`, e o `--affected` por símbolo cai para o arquivo.
- **RF-C4-3** O analyzer registra incerteza por arquivo (`unsure`): `import()`/`require` com expressão, import dinâmico de literal, namespace que escapa (`m[...]` ou `m` usado sem membro), `export * as`, `from x import *`, `importlib`/`__import__`, `eval`/`new Function`, `export default` de expressão (o default importado pode ser um objeto com qualquer membro).
- **RF-C4-4** Os dados de símbolo vivem no nó do `graph.json` (campo `sym`) e seguem a invalidação de hoje (tamanho+mtime, depois hash). Um `graph.json` gravado antes do C4 (sem a marca `symbols`) é relido por inteiro uma vez; `version` continua 1 (formato aditivo). Linhas por referência ficam limitadas a 20 (+ contagem), para o arquivo crescer de forma limitada.

### Consultas

- **RF-C4-5** Três consultas na superfície do grafo que já existe: `symbols <arquivo>`, `callers <arquivo>#<símbolo>` e `impact <arquivo>#<símbolo>`. CLI `nanoctl graph symbols|callers|impact …`; MCP `nano_inspect { target: "overview", graph: { query, target } }`. Nenhum parâmetro novo: o `enum` de `graph.query` ganha `symbols` e `callers`, e o `tools/list` continua ≤ 8.540 bytes (`context:mcp-budget`).
- **RF-C4-6** `callers`: arquivos e linhas que referenciam o símbolo importado (por nome, com alias; membro de namespace; default quando o símbolo é o default), seguindo re-exports de forma transitiva (com guarda de ciclo); usos no próprio arquivo em `internal`; arquivos que só re-exportam em `reexports`. Lista limitada a 50 + contagem.
- **RF-C4-7** `impact <arquivo>#<símbolo>`: fecho do símbolo dentro do arquivo (símbolos de topo cujo corpo referencia o símbolo, transitivamente), chamadores desse fecho e os testes que alcançam os chamadores e os arquivos do fallback pelo grafo de arquivos. Os testes são sempre subconjunto do `impact` do arquivo; a resposta traz `fileTests` (quantos o `impact` do arquivo daria) para comparação.

### Honestidade de precisão

- **RF-C4-8** Toda resposta de símbolo traz `precision: "lexical"` e nunca afirma completude. Quando o analyzer não tem certeza (RF-C4-3), linguagem sem suporte, símbolo não encontrado ou dependente por literal de caminho (`ref:`, ex.: teste que executa um script), a resposta traz `fallback: { reasons, files }` — os arquivos a ler.

### Uso seguro no `check --affected`

- **RF-C4-9** Com `.nano/project.yml` → `graph.symbol_affected: true` (padrão `false`), o plano afetado estreita a seleção de testes de um arquivo alterado quando: a linguagem tem suporte; o arquivo existe na base; as linhas alteradas (lado antigo e novo) caem só dentro de corpos de funções/classes de topo, sem tocar a linha de declaração; o conjunto de símbolos e de imports é o mesmo nos dois lados; nenhum símbolo do fecho é usado em código de topo fora de símbolo; e nenhum dependente do arquivo é incerto. Qualquer dúvida mantém a seleção por arquivo **daquele arquivo**. O plano registra `symbol: { narrowed, fallback }`. Desligado, o plano é idêntico ao de hoje.

## Não funcionais

- **RNF-C4-1** Zero-token, determinístico, sem dependência nova, sem embeddings, sem tree-sitter (Node ≥ 20, sem dependência nativa).
- **RNF-C4-2** Medido no repositório do engine e registrado no PR: tempo de construção do grafo e tamanho do `graph.json` antes/depois; `callers` contra uma linha de base por `grep` em 5 símbolos conhecidos (precisão e revocação).
- **RNF-C4-3** Testes da spec 006 (CA-12..CA-16, CA-35, CA-36) e o encadeamento CA-05 da spec 005 continuam verdes sem edição.

## Critérios de aceite

Status (2026-11-24): todos verificados em `tests/graph-symbols.test.js` (CA-C4-1..CA-C4-9); medições abaixo.

| CA | Verifica | Requisito |
|---|---|---|
| **CA-C4-1** | JS/TS: símbolos com faixa e `exported`, import com alias, namespace, `require`, re-exports e referências que ignoram comentário, string, template e regex | RF-C4-1 |
| **CA-C4-2** | Python extrai símbolos, imports e referências; linguagem sem análise responde `supported: false` com fallback | RF-C4-2, RF-C4-8 |
| **CA-C4-2a** | Go, Java e PHP: `symbols`, `callers` e `impact` em projetos pequenos (`tests/graph-symbols-lang.test.js`), com pacote Go de vários arquivos, import estático Java, `use` com alias PHP e dúvidas `instance-use`/`wildcard-import` | RF-C4-2a, RF-C4-8 |
| **CA-C4-2b** | CommonJS: `callers` por desestruturação, alias e namespace sem fallback; forma ilegível segue com `commonjs-exports` | RF-C4-2b |
| **CA-C4-3** | import dinâmico, `require` com expressão, namespace que escapa e `export *` viram `unsure`/fallback | RF-C4-3, RF-C4-8 |
| **CA-C4-4** | alterar 1 arquivo relê só esse nó e atualiza os símbolos; `graph.json` sem a marca de símbolos é relido; `version` = 1 | RF-C4-4 |
| **CA-C4-5** | `callers` acha usos com alias, membro de namespace e cadeia de re-export, separa `internal` e `reexports` | RF-C4-6 |
| **CA-C4-6** | `impact arquivo#símbolo` dá menos testes que o `impact` do arquivo, é subconjunto dele e inclui os testes dos arquivos de fallback | RF-C4-7 |
| **CA-C4-7** | `check --affected`: desligado = plano de hoje; ligado e só corpo alterado = seleção estreita; assinatura, código de topo ou dependente incerto = seleção por arquivo com motivo | RF-C4-9 |
| **CA-C4-8** | CLI e MCP respondem igual; `tools/list` ≤ 8.540 bytes sem propriedade nova | RF-C4-5 |
| **CA-C4-9** | no repositório do engine, `callers` de um símbolo conhecido lista os importadores reais; medições de RNF-C4-2 no PR | RNF-C4-2 |

## Medições (repositório do engine, 2026-11-24, máquina carregada pela matriz do eval)

| Medida | Antes (3f25bf8) | Depois (C4) |
|---|---|---|
| `graph.json` | 86.343 bytes, 259 nós (333 B/nó) | 168.720 bytes, 267 nós (632 B/nó): +95% |
| construção a frio (CPU, mediana de 7) | 375–390 ms | 624–671 ms |
| construção a frio (relógio, máquina menos carregada) | 201 ms | ~310 ms |
| carga incremental sem mudança (mediana) | ~90–330 ms | igual (nenhum arquivo relido) |
| `tools/list` | 8.521 bytes | 8.519 bytes |

`callers` contra `grep -w` (verdade = arquivos que importam o nome do módulo, conferida por regex de import nomeado):

| Símbolo | Verdade | grep: precisão / revocação | callers: precisão / revocação | fallback |
|---|---|---|---|---|
| `src/core/graph.js#loadGraph` | 9 | 1,00 / 1,00 | 1,00 / 1,00 | — |
| `src/core/git.js#gitRun` | 23 | 1,00 / 1,00 | 1,00 / 1,00 | `modules.js` (import dinâmico) + 2 literais de caminho |
| `src/core/graph.js#walk` | 4 | 0,40 / 1,00 | 1,00 / 1,00 | — |
| `src/core/progress.js#progress` | 5 | 0,42 / 1,00 | 1,00 / 1,00 | 1 literal de caminho |
| `src/core/runner.js#runCommand` | 11 | 0,92 / 1,00 | 1,00 / 1,00 | `modules.js` + 4 literais de caminho |

Limites conhecidos (lexical): sombra de nome por parâmetro local conta como uso; `require`/`import()` por expressão em arquivo que não é dependente no grafo de arquivos é invisível aqui e também no `--affected` por arquivo; exports CommonJS fora das formas de RF-C4-2b não são analisados (o nome declarado é assumido e a resposta diz `commonjs-exports`); em Go, Java e PHP o uso no mesmo pacote/namespace não tem import a ler: vira aresta do grafo de arquivos (`pkg:` = diretório Go, `ns:` = pacote Java declarado ou namespace PHP; arquivo comum nunca depende de teste) e, na consulta de símbolo, dúvida `package-scope` com esses arquivos — a seleção afetada nunca encolhe em silêncio, mas o `impact` por símbolo num pacote de vários arquivos tende ao `impact` do arquivo. A chamada de método por instância é aproximada pelo uso do tipo (Go) ou sinalizada como `instance-use` (Java/PHP); nome que casa com mais de um símbolo (`A.run`, `B.run`) responde `ambiguous-symbol` com o fallback de arquivo. PHP: HTML fora de `<?php … ?>` e corpo de heredoc/nowdoc não são código; `?>` dentro de string PHP encerra o código para o analisador. A marca `symbols` do `graph.json` é por extensão: mudar a extração de uma linguagem relê só os arquivos dela; um grafo sem marcas é relido por inteiro uma vez.
