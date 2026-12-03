import { createChangeRequest as createLocalCr } from './work-items.js';
import { readProject } from './config.js';
import { updateIssueState, withEvents } from './flow-state.js';
import { pickProvider, originRemote } from './scm-resolve.js';
import { userTrust, trustedHost, apiBase, assertTrusted, URL_ENV } from './scm-trust.js';
import { projectEnv, discoverCredential, credentialHint, knownSecrets } from './scm-credentials.js';
import { traceIssues, issueIds } from './scm-issues.js';
import { httpClient } from './scm-http.js';
import { github } from './scm-github.js';
import { gitlab } from './scm-gitlab.js';
import { bitbucket } from './scm-bitbucket.js';
import { azure } from './scm-azure.js';

// Remote SCM in the Community, gated by credentials (human decision
// 2026-11-27, umbrella ADR 0012): each provider turns on when a credential is
// found and otherwise falls back to the local record, saying what would
// enable it. The credential only goes to hosts the user allowed (scm-trust.js).
// Every adapter implements list/create, ci (head-commit jobs), runs (branch
// history), decisions, reviews, issues and milestones (+ log when the
// provider exposes job logs).
export const ADAPTERS = { github, gitlab, bitbucket, azure };

export function providerCapabilities(provider, enabled = false) {
  const remote = Boolean(enabled && ADAPTERS[provider]);
  return {
    mode: remote ? 'remote' : 'local', workItems: 'local', changeRequests: remote ? 'remote' : 'local',
    status: remote, pipelines: remote, pipelineLogs: remote && Boolean(ADAPTERS[provider].log), reviews: remote
  };
}

const view = (provider, source, extra) => ({ provider, source, enabled: false, capabilities: providerCapabilities(provider), ...extra });

function repoHint(provider, remote, trusted) {
  if (remote && !trusted) return `${provider}: host ${remote.host} fora da allowlist do usuário; defina ${URL_ENV[provider]} no ambiente ou em ~/.nano/scm.json`;
  return `repositório ${provider} não identificado: configure o remote origin ou as variáveis NANO_* do repositório no ambiente`;
}

async function connect(root, provider, own, repo, { deps, trust }) {
  const env = await projectEnv(root, deps.env);
  const credential = await discoverCredential(provider, env, { host: own?.host, cli: deps.cli });
  if (!credential) return { hint: `${provider} sem credencial: ${credentialHint(provider)}` };
  const basic = credential.user !== undefined ? [Buffer.from(`${credential.user}:${credential.secret}`).toString('base64')] : [];
  const secrets = [credential.secret, ...basic, ...knownSecrets(env)];
  const allow = (url) => assertTrusted(provider, url, trust);
  try {
    const client = httpClient({ provider, baseUrl: apiBase(provider, trust, own, repo), credential, allow, secrets, downloadHosts: ADAPTERS[provider].downloadHosts, fetchImpl: deps.fetch });
    return { credential: credential.source, client, secrets };
  } catch (error) {
    return { hint: error.message };
  }
}

/**
 * Resolved SCM: `{ provider, source, enabled, origin, hint?, credential?, capabilities, repo? }`
 * plus `adapter`, `client` and `secrets` when enabled. `source: 'user'` = the
 * user opted out. `deps` (tests): env, home, trust, remote, cli, fetch.
 */
export async function scmContext(root, flag, deps = {}, { detect = true } = {}) {
  const trust = deps.trust ?? await userTrust(deps.env, deps.home);
  const remote = 'remote' in deps ? deps.remote : await originRemote(root);
  const ctx = trust.remote ? await resolve(root, flag, deps, { detect, trust, remote }) : view('local', 'user');
  return { ...ctx, origin: remote?.host ?? null };
}

async function resolve(root, flag, deps, { detect, trust, remote }) {
  const { provider, source } = pickProvider(flag, (await readProject(root))?.scm ?? {}, remote, { detect, trust });
  const adapter = ADAPTERS[provider];
  if (!adapter) return view(provider, source, provider === 'local' ? {} : { hint: credentialHint(provider) });
  const trusted = Boolean(remote && trustedHost(provider, remote.host, trust));
  const own = trusted ? remote : null;
  // Destinations come from process.env only, never from the project's .env.
  const repo = adapter.repo((name) => (deps.env ?? process.env)[name] || undefined, own);
  if (!repo) return view(provider, source, { hint: repoHint(provider, remote, trusted) });
  const link = await connect(root, provider, own, repo, { deps, trust });
  if (!link.client) return view(provider, source, { hint: link.hint });
  return { provider, source, enabled: true, credential: link.credential, capabilities: providerCapabilities(provider, true), repo, adapter, client: link.client, secrets: link.secrets };
}

/** What may be printed: no client, no adapter, never a secret. */
export const publicView = ({ adapter, client, secrets, ...rest }) => rest;

export function validateChangeRequestInput(input) {
  const missing = ['title', 'from', 'to'].filter((key) => !input?.[key]);
  if (missing.length) throw new Error(`change request: campos obrigatórios ausentes: ${missing.join(', ')}`);
}

async function localFallback(root, ctx, input) {
  const local = await createLocalCr(root, ctx.provider === 'local' ? input : { ...input, providerFallback: ctx.provider });
  return ctx.hint ? { ...local, notice: `${ctx.hint}; registrado localmente.` } : local;
}

// Opening a PR is a publication: it lands in each linked issue's event log,
// which the receipt reads (autonomy.published). Idempotent on the published
// state (ADR 0013): a re-run that reuses the same open PR finds its publish
// event already there (same provider and number) and writes nothing, so the log
// never gains a duplicate even though opening is a non-idempotent provider verb.
const alreadyPublished = (state, provider, number) =>
  (state.events ?? []).some((event) => event.type === 'publish' && event.action === 'open_pr' && event.provider === provider && event.number === number);

async function recordPublication(root, input, result) {
  const cr = result.changeRequest;
  const linked = input.issue ? [String(input.issue)] : issueIds(cr, await traceIssues(root));
  const event = { at: new Date().toISOString(), type: 'publish', action: 'open_pr', provider: result.provider, number: cr.id, url: cr.url ?? null, reused: result.reused };
  for (const issue of linked.length ? linked : [undefined]) {
    await updateIssueState(root, issue, (state) => alreadyPublished(state, result.provider, cr.id) ? state : withEvents(state, [event]));
  }
}

async function openOrReuse(ctx, input) {
  const existing = (await ctx.adapter.list(ctx.client, ctx.repo, input.from)).find((item) => item.state === 'open');
  if (existing && existing.targetBranch !== input.to) throw new Error(`change request #${existing.id} de ${input.from} já aberto para ${existing.targetBranch}, não ${input.to}; feche ou ajuste o destino`);
  return { provider: ctx.provider, status: 'open', reused: Boolean(existing), changeRequest: existing ?? await ctx.adapter.create(ctx.client, ctx.repo, input) };
}

const AGENT_NEEDS_OPT_IN = 'PR remoto pedido pelo agente exige o opt-in do usuário (remoteChangeRequests em ~/.nano/scm.json ou NANO_SCM_REMOTE_CHANGE_REQUESTS=1)';

/**
 * Remote only with an explicit provider (CLI, a human) or the user's opt-in
 * (remoteChangeRequests in ~/.nano/scm.json); a provider passed by the agent
 * (MCP, `deps.fromAgent`) needs the opt-in too. Otherwise the local record.
 * Idempotent: an open change request of the same branch and target is reused.
 */
export async function createChangeRequest(root, provider, input, deps = {}) {
  validateChangeRequestInput(input);
  const trust = deps.trust ?? await userTrust(deps.env, deps.home);
  if (deps.fromAgent && !trust.remoteChangeRequests && provider && provider !== 'local') return localFallback(root, { provider, hint: AGENT_NEEDS_OPT_IN }, input);
  const ctx = await scmContext(root, provider, { ...deps, trust }, { detect: trust.remoteChangeRequests });
  if (!ctx.enabled) return localFallback(root, ctx, input);
  const result = await openOrReuse(ctx, input);
  await recordPublication(root, input, result);
  return result;
}
