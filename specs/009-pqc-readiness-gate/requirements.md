# Requisitos — gate de PQC-readiness

## Funcionais

- RF-1: `nano_inspect` (`pqc`) / `nanoctl inspect pqc` devolve `inventory: [{ file, line, primitive, role, status, source }]`. `role` ∈ `{key-exchange, signature, key-encapsulation, hash, symmetric, unknown}`; `status` ∈ `{quantum-vulnerable, pqc, hybrid, deprecated, ok}`. `source` ∈ `{code, dependency}`.
- RF-2: `--json` emite o inventário em formato estável e versionado (`pqcInventoryVersion: "1.0"`); a saída humana agrupa por `status` e resume contagem por `role`.
- RF-3: `stack-defs` aceita `cryptoDetectors: [{ pattern, primitive, role, status }]`; packs `generic`, `node` e `python` trazem detectores para RSA, ECDSA/ECDH, Ed25519/X25519, DH clássico e, quando reconhecível, ML-KEM/ML-DSA (`status: pqc`). Packs de framework (Professional) usam o mesmo campo.
- RF-4: Detecção é estática e offline: fonte + manifestos (`package.json`/lock, `requirements.txt`/`pyproject`, `go.mod`). Nenhuma rede, nenhuma execução do código do adotante.
- RF-5: Policy `.nano/policies/pqc.yml` aceita `forbid_new: [primitive|role]`, `require_agility: {enabled, wrapper_hint}`, `targets: {key-exchange: <date>, signature: <date>}`, `mode: advisory|enforce` (default `advisory`). Ausência do arquivo = policy vazia, gate roda só advisory.
- RF-6: Gate `pqc:readiness` roda o inventário, aplica a policy e devolve `{ ok, violations: [{rule, file, line, primitive, fix}], advisories: [...] }`. Em `mode: enforce`, `violations` não vazio reprova; em `advisory`, nunca reprova e tudo vira advisory.
- RF-7: `forbid_new` só considera **código novo/alterado** (linhas do diff contra a base da issue), não o legado — o legado entra como advisory, para não travar o projeto no dia 1. `require_agility` idem.
- RF-8: Receipt 1.3 grava `predicate.pqc: { digest, counts: {quantumVulnerable, pqc, hybrid}, mode }`; a linha guarda só `intoto.pqc: <digest>` (reconstruível), dentro do limite de ≤20% da pasta (RNF-C3-1).
- RF-9: `doctorScore` devolve `advisories` de PQC (fora de `score`/`missing`): `pqc-vulnerable-kex` (primitivo quântico-vulnerável em `key-exchange` sem `targets`), `pqc-hardcoded` (algoritmo literal sem camada de agilidade com `require_agility` ligado). `assess` os lista como `low` (ou `medium` quando há `targets` vencido).
- RF-10: `nano_check` expõe o gate como `pqc:readiness`; seu resultado nomeia cada violação e o passo humano (trocar primitivo, extrair para wrapper configurável, ou registrar exceção na policy).

## Não funcionais

- RNF-1: **Nenhuma dependência nova.** Detecção por padrão textual/leve sobre arquivos já lidos pelo engine; nenhuma lib de parsing nova, nenhuma lib de cripto.
- RNF-2: **Nenhuma tool MCP nova nem parâmetro novo de peso:** um valor a mais no enum de view de `nano_inspect` e o gate em `gates.js`, dentro do `context:mcp-budget` (8.540 bytes).
- RNF-3: Limites do engine respeitados (função ≤20 linhas, arquivo ≤220).
- RNF-4: Falso-positivo é preferível a falso-negativo, mas o inventário marca confiança: detector por literal de algoritmo é `high`; por nome de import genérico, `low`. A saída nunca afirma ausência de cripto.
- RNF-5: Compatível: projeto sem `pqc.yml` e sem `cryptoDetectors` não muda comportamento; `doctor`/`check`/`receipt` seguem iguais, só com os campos aditivos ausentes.
- RNF-6: Zero-token: nenhuma chamada a LLM. A classificação é por tabela de detectores, não por modelo.

## Regras de negócio

- Guardrail é Community: o gate `pqc:readiness`, o inventário e os detectores básicos nunca são pagos nem enfraquecidos. Policies organizacionais de PQC, detectores de framework e maturidade são Professional.
- `require_agility` não proíbe cripto — exige que o algoritmo venha de um ponto configurável (wrapper/factory), para o adotante trocar Ed25519→RSA-3072→ML-DSA sem reengenharia. É a lição da notícia: quem tinha agilidade trocou em dias.
- Exceção explícita na policy (`allow: [{file, primitive, reason}]`) silencia uma violação com rastro — nunca um flag global que desliga o gate sem registro.
- Merge/deploy continua humano: o gate informa, não migra cripto sozinho.
