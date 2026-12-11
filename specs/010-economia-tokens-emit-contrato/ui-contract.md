# Contrato de UI — economia-tokens-emit-contrato

> No Nano Flow não há UI de telas: a "UI" do contrato é **o texto que o agente lê** — o emit. Este contrato define a forma desse texto.

## "Telas" (superfícies de emit)

| Superfície | O que é | Forma alvo |
|---|---|---|
| `rules.md` propagado | regras lidas no cold-start de cada IDE | regras obrigatórias + ponteiro; sem narração de fluxo |
| Protocolo `nano_start` | gate DoR + o que fazer no board | passos estruturados (lista/JSON) |
| Protocolo `nano_accept` | gate DoD | passos estruturados |
| `nano_inspect` | estado do projeto | JSON conciso (já é); prefixo estável |
| `nano_receipt` | evidência | estruturado + bloco de medição de tokens |
| `graph` (map/symbols) | consulta ao grafo | truncado + fallback sob demanda |

## Estados e componentes

- **Passo de protocolo** = `{ ordem, ação, tool, pronto_quando }`. Sem prosa entre passos.
- **Payload de inspect** = prefixo estável (counts, stacks, specs) + sufixo volátil (`commit`, timestamp).
- **Marcador de truncamento** = linha curta indicando quantos itens omitidos + a chamada exata para recarregar.

## Design System (condicional — RF7)

- **Detecção.** Sinais: `packages/ui/**`, arquivo de tokens (`tokens.json`, `theme.*`, CSS vars), Storybook, ou DS declarado em config.
- **Se existe DS:** o emit instrui o agente de frontend a reusar componente/token do DS; proibido inventar estilo/componente novo quando já há equivalente. DS referenciado por **ponteiro** ao arquivo-fonte, nunca re-descrito inline.
- **Se não existe DS:** regra não dispara — nenhum token gasto (condicional).

## Validações e UX (do agente)

- Mesma informação do baseline: nenhum passo/condição perdido no encurtamento.
- Legível por modelo: estrutura > decoração; zero texto ornamental.
- Determinístico: duas chamadas iguais → bytes iguais no prefixo (pré-requisito de cache).
- Sem nome de tool fantasma: todo identificador é acionável.
- DS presente → saída de frontend consistente com o DS (reuso, não reinvenção).
