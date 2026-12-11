# Plano de execução — economia-tokens-emit-contrato

> Documento vivo. Mantenha as seções atualizadas.

## Propósito

Entregar os 6 levers de economia de token no emit do contrato, cada um medido antes/depois e com gate de eval, sem baixar o DoD.

## Progresso

- [x] Pesquisa: 10 PDFs minerados (técnicas + % por paper)
- [x] Mapa técnica → superfície de emit do nano-flow
- [x] Spec criada (010) e preenchida no kernel Community (`nanoai-flow-community`)
- [ ] RF6 — corrigir drift de nomes de tool em `rules.md` (quick win, sem risco)
- [ ] RF2 — `rules.md` ponteiro (medir antes/depois)
- [ ] RF1 — protocolo estruturado em `nano_start`/`nano_accept` (maior retorno)
- [ ] RF3 — prefixo estável nos payloads
- [ ] RF4 — default conciso + caminho mínimo tier:trivial
- [ ] RF5 — observation reduction em `graph`
- [ ] RF7 — aderência ao DS condicional (detecção + instrução por ponteiro; gancho `packages/ui/**` do agente dev-frontend)
- [ ] Eval gate em cada lever; reverter o que falhar
- [ ] `nano_check` → `nano_accept` → `nano_receipt`

## Descobertas

- nano-flow já enxuto no núcleo (rules 30 linhas; inspect overview ~250 tok). Ganho real: protocolo em prosa + duplicação rules×tools.
- Drift confirmado: `rules.md` cita 5 nomes de tool inexistentes.
- Quirk: `nano_plan` gravou o rascunho da spec no checkout **main** do fork de engine, não na worktree (cwd do main). Spec foi movida manualmente. Ligar ao bug conhecido de hook/cwd-main.
- Porte: rascunho original nasceu no fork pessoal de engine; a spec canônica vive aqui, no kernel Community (ADR 0008). CLI Community trata `spec` como Professional, então os 8 arquivos foram criados à mão.

## Decisões

- Ordem por esforço×retorno: RF6 (trivial) → RF2 → RF1 (core) → RF3/4/5.
- Gate de acurácia é bloqueante (lição da minificação: −42% token custou −12 pontos de resolução).
- Mudança de forma de saída = retrocompatível (não mexe em assinatura de tool).

## Avaliação do timeout do comando `test` (não alterado)

O diagnóstico original de estouro de timeout veio de um fork de engine cuja suíte
roda **serial** (`--test-concurrency=1`, ~113–133 s) e batia no cap de 120 s sob
carga. Esse diagnóstico **não se aplica ao kernel Community**. Medido antes de
decidir:

- `.nano/commands.yml` → `test.timeout_seconds` já é **600 s** (não 120 s). Idem
  `coverage` (600 s).
- A suíte roda **paralela** desde 1.9.4 (`availableParallelism() - 1` processos,
  7-way em 8 núcleos). Referência de máquina limpa: `check` com mediana **89 s**
  (CHANGELOG 1.9.4, 207 s → 89 s). 1216 testes, 0 falhas.
- Medição local aqui: `node tools/test-suite.mjs` (direto, fora do engine) deu
  **542 s e 615 s** em duas rodadas. Essa duração é **contenção de CPU**, não o
  custo real da suíte: a máquina rodava várias sessões Claude + servidores MCP em
  paralelo, disputando os 8 núcleos que a suíte 7-way quer inteiros.
- O engine **já trata exatamente esse caso**: `timeout_seconds` é só o prazo
  **base**; sob carga pesada de outras sessões (ou memória livre abaixo da
  reserva) o engine estica +25% por janela até `resources.timeout_stretch_max` ×
  base (padrão 3 = **1800 s**), com a extensão visível no progresso, em
  `timeoutExtendedS` e em `runs.jsonl` (CHANGELOG 1.9.x, "Timeout acompanha a
  carga de fora do comando"). A medição direta via `node` **pula** esse stretch;
  o comando `test` real via `nano_check` não pula.

Conclusão: **nenhuma mudança de timeout**. O custo limpo da suíte (~89 s de
`check`) está muito abaixo do base de 600 s, e o stretch load-aware (até 1800 s)
absorve justamente a contenção que inflou a medição local. Bater no cap aqui foi
artefato de máquina saturada, não problema do contrato — aumentar o cap seria
ruído sem problema a resolver e duplicaria o mecanismo de stretch que já existe.

## Interfaces e dependências

- `.nano/model/rules.md` + `nanoctl emit` (propagação).
- Templates de emit do engine (pacote global 1.9.x) — RF1/RF3/RF5 podem exigir mudança no engine, alvo 1.9.4.
- Eval: corpus `harness-research-2026` / suite do projeto.

## Validação

- Por lever: contagem de tokens antes/depois (`tiktoken`) no receipt.
- `nano_check` + eval sem regressão de DoD.

## Resultado e retrospectiva

(a preencher no accept)
