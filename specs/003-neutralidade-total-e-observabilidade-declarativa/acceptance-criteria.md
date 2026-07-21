# Critérios de aceite — neutralidade-total-e-observabilidade-declarativa

- [x] **CA-IDENTITY:** package, help, README, extensão, schemas e update check usam `nano-flow`, sem identidade empresarial ou URL de registry interno.
- [x] **CA-DEFAULTS:** init sem opções gera SCM/CI local e somente contexto portátil `agents`; cobertura mede targets configurados.
- [x] **CA-NEUTRALITY:** gate detecta termos proibidos nos paths configurados e passa no próprio repositório.
- [x] **CA-OBS-CONTRACT:** contrato não aplicável exige justificativa; contrato aplicável exige owner, sinais, runbook e comando do catálogo.
- [x] **CA-OBS-RUN:** capability roda apenas o `command_ref` catalogado e propaga sucesso/falha como evidência.
- [x] **CA-PARITY:** observabilidade aparece em CLI e MCP e a paridade continua verde.
- [x] **CA-DOCS:** documentação canônica diferencia núcleo, adapters opcionais, responsabilidade do projeto e limites do umbrella.
- [x] **CA-VALIDATION:** `nano_run_check` e `nano_accept` passam e um receipt é gerado.
