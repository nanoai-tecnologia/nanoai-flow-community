# Quickstart

## 1. Preparar o projeto

```bash
npx nano-flow init --yes
```

Isso cria:

- `.nano/project.yml`
- `.nano/commands.yml`
- `.nano/permissions.yml`
- `.nano/policies/*`
- `.nano/neutrality.yml`
- `.nano/observability.yml`
- `.nano/runbooks/*`
- `AGENTS.md`
- `.mcp.json`
- CI local

Adapters de host/CI/SCM são opt-in. Para um host específico, use `nanoctl emit --ide <adapter>`.

## 2. Rodar validações

```bash
nanoctl check
nanoctl observability --run
```

## 3. Gerar evidência

```bash
nanoctl receipt
```

## 4. Usar com agente via MCP

No agent host escolhido pelo projeto, aponte o MCP para:

```bash
nanoctl mcp
```

## 5. Usar com IDE

```bash
nanoctl runtime start
```

Depois a extensão chama `http://127.0.0.1:7844`.
