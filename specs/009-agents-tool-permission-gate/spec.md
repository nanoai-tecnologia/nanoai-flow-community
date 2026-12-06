# Spec: agents-tool-permission-gate

## Objetivo

Adicionar o gate `agents:tool-permission`: cada papel em `.nano/agents/*.yml`
declara explicitamente as ferramentas que pode usar (`allowed_tools`), no mesmo
princípio de menor privilégio que já governa `allowed_paths`. Fecha AIVSS #1
(Tool Misuse) e #2 (Access Control): sem a declaração, um agente herda qualquer
ferramenta do harness.

## Escopo

- Regra de policy `architecture.tool_permission` (default OFF / no-op).
- Gate `agents:tool-permission` sobre `.nano/agents/*.yml` quando a regra está ON:
  - cada doc de agente deve declarar `allowed_tools` (lista não vazia);
  - nenhuma tool pode estar em `allowed_tools` e `forbidden_tools` ao mesmo tempo.
- Severidade `high` no assess.
- Enfileirado no mesmo `policyGates` de `agents:scope`.
- Classificação human-only na auto-evolução (guardrail / plano de controle).

## Não-escopo

- Ligar a regra e popular `allowed_tools` nos agentes do próprio repo: é mudança
  de guardrail (anti-tamper / modify_guardrails), decisão humana. A regra nasce
  OFF; o snippet de ativação fica documentado no PR.
- Checagem em tempo de execução de qual tool um agente de fato chamou: o gate é
  estático sobre a declaração, não um runtime enforcement.

## Contexto

Portado do design validado no repo legado `nano-flow` (PR jeanstayne/nano-flow#22)
e adaptado à estrutura 1.9.5 do Community: `governance.js` (gate), `gates.js`
(`policyGates`), `assess.js` (`GATE_SEVERITY`), `fixes.js` (mensagem de correção),
`evolution-proposals.js`/`evolution-stats.js` (classificação de integridade).
