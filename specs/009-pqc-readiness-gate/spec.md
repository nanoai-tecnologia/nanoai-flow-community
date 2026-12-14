# Spec: gate de PQC-readiness (inventário de cripto + policy)

> **Rascunho** — não passou por `nano_plan` (`spec`) nem pelo gate de entrada. Base para discussão e DoR.

## Objetivo

Dar ao projeto **adotante** do Nano Flow uma forma portátil e sem dependência nova de (1) **inventariar** onde a criptografia de chave pública vive no código, (2) **barrar** a introdução de primitivo quântico-vulnerável novo via gate e (3) **atestar** o estado de PQC-readiness no receipt, como evidência de migração ao longo do tempo.

O ganho não é o Nano Flow trocar a própria assinatura (isso é o ADR de cripto-agilidade do `receipt.sign`, separado). É o Nano Flow virar **ferramenta de migração PQC do adotante** — porque o bloqueador nº 1 da indústria é não saber onde a cripto está (CSA: <5% com plano formal), e os prazos federais (EO 14409: assinaturas PQC até 2031) viram requisito de procurement para o público do Professional.

## Escopo

1. **Inventário de cripto.** `nano_inspect` ganha a view `pqc` (equivalente CLI `nanoctl inspect pqc [--json]`): varre fonte + manifestos de dependência e lista cada uso de primitivo de chave pública, classificado por **papel** (`key-exchange`, `signature`, `key-encapsulation`) e **status** (`quantum-vulnerable`, `pqc`, `hybrid`, `deprecated`). Saída humana + JSON estável.
2. **Detectores por stack.** `stack-defs` ganha `cryptoDetectors`: padrões por linguagem (import/chamada/algoritmo literal), emitidos como hints. Community cobre `generic`/`node`/`python`; packs avançados (Professional, `.nano/stacks.json`) adicionam frameworks.
3. **Policy `.nano/policies/pqc.yml`.** Regras opt-in: `forbid_new` (primitivos proibidos em código novo), `require_agility` (cripto deve vir de wrapper configurável, não algoritmo hard-coded), `targets` (prazos por papel). De dono humano.
4. **Gate `pqc:readiness`.** Roda inventário + policy. **Modo advisory por padrão** (não reprova o check); modo `enforce` opt-in reprova quando o diff introduz primitivo proibido ou viola `require_agility`. O gate (guardrail) é **Community e nunca pago nem enfraquecido** (ADR 0004 §princípios).
5. **Atestação no receipt.** O `sha256` do snapshot do inventário entra em `predicate.pqc` do receipt 1.3 (aditivo, como o snapshot do oráculo), ligando "estado de PQC-readiness" à árvore git. Prova de progresso verificável fora do processo.
6. **doctor/assess.** `advisories` de PQC fora do score: primitivo quântico-vulnerável em papel `key-exchange` sem plano, algoritmo hard-coded sem camada de agilidade. Maturidade (5 níveis, Professional) mapeia cobertura do inventário.
7. Testes e CHANGELOG. Guia e ADR no umbrella (docs não moram na Community).

## Não-escopo

- **Implementar cripto PQC.** O engine não cifra, não assina com ML-DSA nem embute ML-KEM no código do adotante. É **detecção + policy + evidência**, não biblioteca.
- **Trocar algoritmo do adotante automaticamente.** Sem auto-fix que reescreve cripto; o gate aponta, o humano decide.
- **Migrar o `receipt.sign` do próprio engine para ML-DSA.** Fica no ADR 0012 (cripto-agilidade do `receipt.sign`, umbrella).
- **Análise dinâmica/runtime.** Detecção é estática e offline. Cripto resolvida em runtime (algoritmo vindo de config lida em execução) fica como advisory, não erro.
- **Garantir ausência de cripto.** O inventário reduz, não elimina, o ponto cego: ofuscação, reflexão e binário de terceiro não são cobertos. O resultado diz o que achou, não que não há mais nada.

## Contexto

- Superfície de cripto do **próprio** Nano Flow é só assinatura (receipt/licença Ed25519) e hash (SHA-256) — sem confidencialidade, HNDL não aplica. Já o **adotante** tem TLS, troca de chave e dado em repouso: é nele que "proteção de dados" e harvest-now-decrypt-later mordem.
- Ed25519 é curva elíptica. A divulgação Anthropic/OpenAI de dez/2026 (fraqueza matemática em ECC, sem quebra prática, RSA-2048 e padrões PQC intactos) não é emergência, mas é o gatilho concreto: Google passou a trocar chaves de assinatura ECC mantendo RSA; Mozilla acelerou Firefox; NSA pediu transição imediata. O gate dá ao adotante a alavanca para fazer o mesmo no código dele.
- Mecanismo reusa o que já existe: view de `nano_inspect`, `hints` de `stack-defs`, gate em `gates.js`, `advisories` de `doctor` (spec 004) e `predicate` do receipt 1.3 (spec 007 / C3). Sem tool MCP nova, dentro do `context:mcp-budget`.
- Fronteira Community/Professional: gate + inventário + detectores básicos = Community (guardrail fundamental). Policies organizacionais de PQC, detectores de framework e dashboard de maturidade = Professional.

## Critérios de aceite

Ver `acceptance-criteria.md`.
