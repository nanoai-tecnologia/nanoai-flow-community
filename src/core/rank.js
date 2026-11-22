import { resolveProjectPathSafe } from './path-sandbox.js';

// Generate-N-and-filter, kernel side. A probabilistic agent produces N candidate
// worktrees; the deterministic kernel runs the oracle in each and ranks them.
// Throw enough candidates and keep only the one that passes: P(at least one
// correct) climbs fast when the verifier is cheap and trustworthy. The kernel
// only judges — it never spawns worktrees or calls an LLM (zero-token). The host
// (Claude Code) does the generation and adopts the winner.

function bucket(entry) {
  return entry.status === 'passed' ? 0 : 1;
}

function compareCandidates(a, b) {
  if (bucket(a) !== bucket(b)) return bucket(a) - bucket(b);
  if (a.oracleScore !== b.oracleScore) return b.oracleScore - a.oracleScore;
  if (a.failedChecks !== b.failedChecks) return a.failedChecks - b.failedChecks;
  return a.candidate < b.candidate ? -1 : a.candidate > b.candidate ? 1 : 0;
}

async function evaluate(root, rel, options, oracle) {
  const target = await resolveProjectPathSafe(root, rel);
  const check = await oracle(target, { skipProjectCommands: options.skipProjectCommands !== false, role: options.role });
  return {
    candidate: rel,
    status: check.status,
    oracleScore: check.capabilities?.oracle?.score ?? 0,
    failedChecks: check.checks.filter((item) => item.status === 'failed').length
  };
}

// `oracle` is the check run in each candidate: flow.js passes runCheck. It is
// injected rather than imported so that rank.js does not depend on checks.js,
// and a test of slots or ranking can hand in a narrower oracle (spec 006, CA-15).
export async function rankCandidates(root, options = {}, oracle) {
  if (typeof oracle !== 'function') throw new Error('rankCandidates: oracle (função de check) é obrigatório');
  const candidates = Array.isArray(options.candidates) ? options.candidates : [];
  const evaluated = [];
  for (const rel of candidates) evaluated.push(await evaluate(root, rel, options, oracle));
  const ranked = [...evaluated].sort(compareCandidates);
  return { ranked, winner: ranked[0] ?? null };
}
