import { ciStatus } from './scm-read.js';
import { classified } from './failure-class.js';

// Spec 007 B7 with a remote SCM: in a CI round (`check --ci-round`), each
// failed job of the head commit's remote CI joins the check as a failed
// command gate carrying the job's log tail. The existing repair flow
// (ci-repair.js → next) then reads it like any local failure: a localized
// test/lint/type failure gets a repair step, anything else abstains.

// Hosted runners check out under a workspace path (GitHub, Azure, Bitbucket,
// GitLab /builds/<project>); stripping it makes log locations repository-relative.
const WORKSPACES = [/\/home\/runner\/work\/[^/\s]+\/[^/\s]+\//g, /[A-Za-z]:\\a\\[^\\\s]+\\[^\\\s]+\\/g,/\/home\/vsts\/work\/\d+\/s\//g, /\/opt\/atlassian\/pipelines\/agent\/build\//g];

function relativeLog(log, repo) {
  const patterns = typeof repo === 'string' ? [...WORKSPACES, `/builds/${repo}/`] : WORKSPACES;
  return patterns.reduce((text, pattern) => text.replaceAll(pattern, ''), String(log ?? ''));
}

function jobGate(provider, repo, job) {
  const name = `ci:${job.name}`;
  const result = { ok: false, code: 1, stdout: relativeLog(job.log, repo), stderr: '' };
  const gate = { name, status: 'failed', message: `CI remoto (${provider}) falhou em ${job.name}${job.url ? ` — ${job.url}` : ''}`, result };
  return classified(gate, result, name);
}

export async function withRemoteCi(root, result, args = {}, deps = {}) {
  if (!args.ciRound) return result;
  const report = await ciStatus(root, { logs: true }, deps);
  if (report.provider === 'local') return result;
  if (!report.enabled) return { ...result, remoteCi: { provider: report.provider, enabled: false, hint: report.hint } };
  const ci = report.ci;
  const remoteCi = { provider: report.provider, enabled: true, state: ci.state ?? 'unknown', sha: report.sha, ...(ci.error ? { error: ci.error } : {}) };
  const gates = (ci.failed ?? []).map((job) => jobGate(report.provider, report.repo, job));
  if (!gates.length) return { ...result, remoteCi };
  return { ...result, status: 'failed', exitCode: 1, checks: [...(result.checks ?? []), ...gates], remoteCi };
}
