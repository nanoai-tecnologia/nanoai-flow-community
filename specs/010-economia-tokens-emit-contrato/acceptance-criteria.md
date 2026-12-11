# Critérios de aceite — economia-tokens-emit-contrato

- [ ] Protocolo de `nano_start`/`nano_accept` emitido como passos estruturados; contagem de tokens ≥30% menor que o baseline, mesma informação (RF1).
- [ ] `rules.md` reduzido para regras + ponteiro; sem narração passo a passo duplicada das tools; propagado por `nanoctl emit` sem drift (RF2).
- [ ] Todo nome de tool em arquivos emitidos corresponde a tool MCP real; `grep` de nomes antigos (`nano_create_spec`, `nano_list_commands`, `nano_run_command`, `nano_generate_receipt`, `nano_inspect_project`) retorna vazio (RF6).
- [ ] Campos voláteis (`commit`, timestamp, ids) ao fim dos payloads emitidos; prefixo estável verificado byte-a-byte entre duas chamadas idênticas (RF3).
- [ ] `detail:concise` default confirmado; caminho mínimo de tools para `tier:trivial` documentado (RF4).
- [ ] Saídas `graph` grandes truncadas com instrução de recarregar; fallback funcional (RF5).
- [ ] Com DS presente, o emit instrui seguir o DS (reusar componente/token, referência por ponteiro); com DS ausente a regra não dispara e não gasta token (RF7).
- [ ] Relatório antes/depois de tokens por lever anexado ao receipt (RNF2).
- [ ] Eval roda e não baixa a resolução/DoD abaixo de 0,90× baseline; levers que falham foram revertidos (RNF1).
- [ ] `nano_check` passou.
