import { createChangeRequest as createLocalCr } from './work-items.js';
import { readProject } from './config.js';
import { pickProvider, ownRemote, originRemote } from './scm-resolve.js';
import { projectEnv, discoverCredential, credentialHint } from './scm-credentials.js';
import { httpClient } from './scm-http.js';
import { github } from './scm-github.js';
import { gitlab } from './scm-gitlab.js';
import { bitbucket } from './scm-bitbucket.js';
import { azure } from './scm-azure.js';

// Remote SCM in the Community, gated by credentials (human decision
// 2026-11-27, umbrella ADR 0012): each provider turns on when a credential is
// found and otherwise falls back to the local record, saying what would
// enable it. Every adapter implements list/create, ci (head-commit jobs),
// runs (branch history), decisions and reviews (+ log when the provider
// exposes job logs).
export const ADAPTERS = { github, gitlab, bitbucket, azure };

export function providerCapabilities(provider, enabled = false) {
  const remote = Boolean(enabled && ADAPTERS[provider]);
  return {
    mode: remote ? 'remote' : 'local', workItems: 'local', changeRequests: remote ? 'remote' : 'local',
    status: remote, pipelines: remote, pipelineLogs: remote && Boolean(ADAPTERS[provider].log), reviews: remote
  };
}

const view = (provider, source, extra) => ({ provider, source, enabled: false, capabilities: providerCapabilities(provider), ...extra });

/**
 * Resolved SCM: `{ provider, source, enabled, hint?, credential?, capabilities }`
 * plus `adapter`, `client` and `repo` when enabled. `deps` (tests): env, remote, cli, fetch.
 */
export async function scmContext(root, flag, deps = {}) {
  const config = (await readProject(root))?.scm ?? {};
  const remote = 'remote' in deps ? deps.remote : await originRemote(root);
  const { provider, source } = pickProvider(flag, config, remote);
  if (provider === 'local') return view(provider, source);
  const adapter = ADAPTERS[provider];
  if (!adapter) return view(provider, source, { hint: credentialHint(provider) });
  const own = ownRemote(provider, remote, config.hosts);
  const env = await projectEnv(root, deps.env);
  const repo = config.repo ?? adapter.repo(env.get, own);
  if (!repo) return view(provider, source, { hint: `repositório ${provider} não identificado: configure o remote origin ou scm.repo em .nano/project.yml` });
  const credential = await discoverCredential(provider, env, { host: own?.host, cli: deps.cli });
  if (!credential) return view(provider, source, { hint: `${provider} sem credencial: ${credentialHint(provider)}` });
  const client = httpClient({ provider, baseUrl: config.base_url ?? adapter.baseUrl(env.get, own, repo), credential, fetchImpl: deps.fetch });
  return { provider, source, enabled: true, credential: credential.source, capabilities: providerCapabilities(provider, true), adapter, client, repo };
}

/** What may be printed: no client, no adapter, never the secret. */
export const publicView = ({ adapter, client, ...rest }) => rest;

export function validateChangeRequestInput(input) {
  const missing = ['title', 'from', 'to'].filter((key) => !input?.[key]);
  if (missing.length) throw new Error(`change request: campos obrigatórios ausentes: ${missing.join(', ')}`);
}

async function localFallback(root, ctx, input) {
  const local = await createLocalCr(root, ctx.provider === 'local' ? input : { ...input, providerFallback: ctx.provider });
  return ctx.hint ? { ...local, notice: `${ctx.hint}; registrado localmente.` } : local;
}

// Idempotent: an open change request for the same source branch is reused.
export async function createChangeRequest(root, provider, input, deps = {}) {
  validateChangeRequestInput(input);
  const ctx = await scmContext(root, provider, deps);
  if (!ctx.enabled) return localFallback(root, ctx, input);
  const existing = (await ctx.adapter.list(ctx.client, ctx.repo, input.from)).find((item) => item.state === 'open');
  const changeRequest = existing ?? await ctx.adapter.create(ctx.client, ctx.repo, input);
  return { provider: ctx.provider, status: 'open', reused: Boolean(existing), changeRequest };
}
