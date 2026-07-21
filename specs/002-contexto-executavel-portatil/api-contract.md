# Contrato de API — contexto-executavel-portatil

## Endpoints

Não há endpoint HTTP novo.

## Payloads

- `nano_emit`: mantém o payload atual; passa a projetar skills e escopos adicionais.
- `nano_create_spec`: mantém `{ name }`; a resposta inclui o novo arquivo `execution-plan.md`.
- `nano_doctor`: mantém o schema atual e acrescenta checks nomeados sem remover campos.

## Respostas e erros

- Skill inválida: erro operacional com nome/caminho e motivo verificável.
- Recurso fora da raiz: bloqueio pelo sandbox físico existente.
- Arquivo de host customizado: `unchanged` quando create-only.

## Versionamento

Mudança aditiva, compatível com o contrato 1.x atual.
