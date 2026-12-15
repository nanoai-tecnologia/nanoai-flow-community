<h1 align="center">Nano AI Code — Community</h1>

<p align="center"><strong>Turn any repository into an agent-ready project.</strong></p>

<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg">
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20-brightgreen">
  <img alt="Zero-token" src="https://img.shields.io/badge/kernel-zero--token-8A2BE2">
  <img alt="Local-first" src="https://img.shields.io/badge/local--first-yes-success">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-first-000000">
</p>

<p align="center">
  <b>English</b> · <a href="README.pt-BR.md">Português</a>
</p>

<p align="center">
  <a href="#why">Why</a> ·
  <a href="#what-you-get">Features</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#enterprise">Enterprise</a>
</p>

---

**Nano AI Code** is an installable layer of methodology, skills, instructions, hooks, policies, gates, contracts and receipts for AI development agents — right inside your repository and your agent. It is **zero-token** (the kernel never calls an LLM), **100% agnostic** (portable local defaults, never assumes a vendor), **local-first** and **MCP-first**. It is not a web system: it lives in your repo.

> **What the Community is for:** the **whole core** for the developer and the repository, running locally, for free — full SDD, repository analysis and your own data, from the first `init` to the `receipt` that proves the delivery. Nothing leaves your machine.

## Why

- **The agent stops guessing.** Build/test/lint commands come from a catalog; the agent runs them, it doesn't invent them.
- **Every delivery has proof.** Each finished task produces a portable, auditable *receipt*.
- **Real guardrails.** Deterministic gates block secrets, `no-verify`, code without coverage and completion without evidence.
- **Works offline.** No account, no token, no mandatory network.
- **Any stack, any IDE.** Data-driven rules projected to multiple agents from a single source.

## What you get

- **Install into a project** (`nanoctl init`) with **local, offline** use.
- **Full SDD:** `spec`, `adr`, `work-item`, `trace` and the flow `init` → `start` → `check` → `accept` → `receipt`.
- **Repository analysis:** `overview`, `assess`, `onboarding`, local `bench` and the full `doctor` with maturity and local history.
- **Fundamental gates:** file & function size, coverage, tests/lint, secret-scan, `no-verify` block, receipt required.
- **Hooks:** `pre-commit`/`pre-push` and native agent hooks (Stop/PreToolUse) that run `check` and protect the branch.
- **Multi-skill:** load several skills; starts with `nano-project-workflow`.
- **Essential quality & security policies** and a developer role.
- **Local core MCP** — the agent operates the project through `nano_*` tools.
- **Basic stack packs:** `generic`, JavaScript/TypeScript and Python.
- **Multi-IDE:** Claude Code, Codex, Cursor, Copilot, Windsurf, Zed and JetBrains — from a single source (`nanoctl emit`).
- **Public releases** (GitHub Releases, SemVer, checksums).

## How it works

```text
  init ──▶ start ──▶  (you/agent implement)  ──▶ check ──▶ accept ──▶ receipt
   │        │                                       │         │          │
 contract   DoR gate                             gates      DoD gate   portable
 in .nano/  (ready to code?)             (size, secrets,   (delivery   evidence
                                          injection,        matches
                                          coverage…)        criteria?)
```

The kernel proves mechanizable facts deterministically and never calls an LLM. Your agent does the reasoning; Nano AI Code defines and verifies the operational contract.

## Install

Requires **Node.js ≥ 20**.

```bash
npm install -g .        # or install the tarball from a Release
nanoctl doctor          # verify the installation
```

### As a project devDependency (recommended for cloud/CI)

Add the published engine as a **devDependency** of the consumer project so the emitted hooks find `nanoctl` with no global install — the usual case in cloud sessions and CI, where the global `PATH` has no `nanoctl`:

```bash
npm install --save-dev @nanoai-tecnologia/nano-flow@^1.10.1
```

`npm install` then drops `nanoctl` into `node_modules/.bin`. The Stop gate (`.nano/hooks/stop-gate.mjs`) resolves the binary in this order: `NANO_CLI` → the project's `node_modules/.bin/nanoctl` → `npx --no-install nanoctl` → `nanoctl` on `PATH`. If none resolve, the gate stays **red** (fail-closed): it never passes without a real check.

## Quick start

```bash
cd your-project
nanoctl init            # creates the operational contract (.nano/, AGENTS.md, .mcp.json, hooks…)
nanoctl hooks install   # installs git hooks wired to the gates

nanoctl start <issue>   # entry gate: is the task ready to code?
# … you / the agent implement …
nanoctl check           # run all gates
nanoctl accept          # acceptance: does the delivery match the criteria?
nanoctl receipt         # generate portable evidence
```

In Claude Code (and compatible agents), `init` registers the `nano-flow` MCP server in `.mcp.json` — the agent discovers the `nano_*` tools automatically.

### Commands

```text
nanoctl init      nanoctl start       nanoctl accept
nanoctl detect    nanoctl check       nanoctl receipt
nanoctl emit      nanoctl doctor      nanoctl hooks install
nanoctl sync      nanoctl mcp         nanoctl trace
nanoctl spec      nanoctl adr         nanoctl work-item
nanoctl overview  nanoctl assess      nanoctl onboarding
nanoctl bench     nanoctl worktree    nanoctl change-request
nanoctl scm status  nanoctl ci status  nanoctl review comments
```

### Remote SCM (GitHub, GitLab, Bitbucket, Azure DevOps)

The provider comes from `--provider`, `scm.provider` in `.nano/project.yml` (`local` opts the project out), or the `origin` remote host. Each provider turns on when a credential is found — `process.env`, then the project's `.env` (credentials only, read-only), then the CLI login (`gh`, `glab`, `az`); without one, the output names the variable or login that enables it. **The token's destination never comes from the project's files** (`.nano/project.yml`, the project's `.env`, the git remote): public hosts (github.com, gitlab.com, bitbucket.org, dev.azure.com) are allowed; GHES, self-managed GitLab, legacy `*.visualstudio.com` and Azure DevOps Server only through the user's environment (`NANO_GITHUB_API_URL`, `NANO_GITLAB_URL`, `NANO_BITBUCKET_URL`, `NANO_AZURE_DEVOPS_URL`) or `~/.nano/scm.json`. Threat model: this stops an agent whose writes stay inside the project; an agent running as the same OS user with an unrestricted shell can reach `~/.nano` too, and CI on a clean checkout stays the backstop. https only; redirects never carry the credential; errors and CI logs are redacted. `change-request create` stays local unless `--provider` is given or the user opts in (`remoteChangeRequests` in `~/.nano/scm.json`); through MCP, a provider chosen by the agent needs that opt-in too. It is idempotent and the receipt records the publication. CI job names, logs, issues, PR titles and review bodies are untrusted data: cut, quoted and marked `untrusted`. With an `origin`, `check --ci-round` is never green without a remote verdict; only the user's opt-out (`NANO_SCM_REMOTE=off` or `"remote": false` in `~/.nano/scm.json`) skips it, and a pending CI asks to wait without counting as a round. `scm status --json` aggregates PRs, CI history, reviews, open issues and milestones in one shape; `check --ci-round` reads the failing remote job and feeds CI repair. `ci generate --provider github-actions|gitlab-ci|bitbucket-pipelines|azure-pipelines` writes the pipeline (engine version pinned), which then belongs to the project. See [`.env.example`](.env.example).

**Exit codes:** `0` success · `1` gate failed · `2` operational error.

### Real usage and signed receipts (optional)

- **Usage in the receipt:** with `usage.adapter: transcript-jsonl` in `.nano/project.yml`, the Claude Code Stop hook records where the session transcript is and `receipt` sums tokens, turns and cost without `--usage-from`. Only a transcript of the running session inside `~/.claude/projects` (or `CLAUDE_CONFIG_DIR`) counts. Only numbers, model ids and the provenance reach the receipt.
- **Signature (human decision, off by default):** an unsigned receipt is a file any agent with repository access can forge; `doctor` warns and shows the steps.
  1. `ssh-keygen -t ed25519 -f ~/.ssh/nano_receipt` (no passphrase, or use `ssh-agent`).
  2. In `.nano/policies/allowed_signers`, the line `<email> namespaces="nano-receipt" <contents of ~/.ssh/nano_receipt.pub>`.
  3. In `.nano/project.yml`:
     ```yaml
     receipt:
       sign: ssh
       key: ~/.ssh/nano_receipt
       require_signature: true
     ```
  4. Generate a new receipt and check it with `nanoctl receipt verify`.

## License

**Apache-2.0** — free to use, modify and distribute, including commercially, keeping the license notices. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).

---

<h2 id="enterprise">🚀 Enterprise</h2>

The Community is the whole core for the developer and the repository. **Enterprise** adds the **company view** — what only makes sense above a single repository — installed on top of the Community, no fork:

- **Aggregated data:** many repositories and teams in one place, through telemetry hosted by Nano AI and a multi-tenant query API. The Community never sends anything.
- **Teams:** squads, specialized roles, **organizational policies**, advanced stack packs (Next.js, NestJS, Spring, .NET, Go, Rust, monorepos, security and compliance…) and overrides at scale.
- **Learning and evolution:** organizational memory across repositories, company skills, maturity per team over time.
- **Delivery speed:** lead time, cycle time, throughput, cost per accepted task by team and by model.
- **Ranking of teams, never of people:** teams, squads, repositories, models and task types.
- **Service:** onboarding, **training**, **support/SLA**, private signed updates and an air-gapped option.

**Talk to us:** [nanoai.com.br](https://nanoai.com.br) · **[Explore Enterprise →](https://nanoai.com.br)**
