// Failure class of a command run (spec 007, RF-A7-1). `infra` is a failure the
// code under test did not cause: a timeout with no output, a spawn error, a full
// disk, the network, or a heavy-command queue that expired before a slot freed.
// Everything else is `code`. Infra failures do not count toward
// `escalate_after`: a bigger model does not fix a full disk.
// A failed test named in the tail by a test runner (TAP `not ok N`, go's
// `--- FAIL:`, the engine's own pt-BR failed-tests summary) is a code signal that wins
// over the infra regex: a real test failure may print ECONNREFUSED. Generic
// words (`✖`, `FAIL`, `FAILED`) are not, since infra errors print them too.

const SPAWN = /\bspawn\b[^\n]*\b(?:ENOENT|EACCES|EPERM|EBUSY|EAGAIN|EMFILE|ENFILE)\b|spawn retry esgotado/i;
const DISK = /\bENOSPC\b|no space left on device/i;
const NETWORK = /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)\b|socket hang up/i;
const QUEUE = /fila de comandos pesados esgotada/;
const FAILED_TEST = /^\s*(?:not ok \d+\b|--- FAIL:|Testes que falharam \(\d+\))/m;
const TAIL_LINES = 20;

const tailOf = (text) => String(text ?? '').split(/\r?\n/).slice(-TAIL_LINES).join('\n');
const silent = (result) => !String(result.stdout ?? '').trim() && !String(result.stderr ?? '').trim();

function textReason(text) {
  if (SPAWN.test(text)) return 'erro de spawn';
  if (DISK.test(text)) return 'sem espaço em disco';
  if (NETWORK.test(text)) return 'erro de rede';
  return null;
}

// Why a failed run is infra, or null when it is a code failure. A timeout that
// printed something is code: the suite ran and hung on its own.
export function infraReason(result) {
  if (!result || result.ok) return null;
  if (result.timedOut) return silent(result) ? 'timeout sem saída' : null;
  if (QUEUE.test(result.error ?? '')) return 'vaga do semáforo esgotada';
  const tail = `${tailOf(result.stderr)}\n${tailOf(result.stdout)}`;
  if (FAILED_TEST.test(tail)) return null;
  const reason = textReason(`${result.error ?? ''}\n${tail}`);
  if (reason) return reason;
  // No exit code and no signal: the process never ran (child `error` event).
  return result.code === null && !result.signal && 'stdout' in result ? 'erro de spawn' : null;
}

// Failed leaves of a run: a composed command opens up into its failed children.
export function failedLeaves(name, result) {
  if (!result || result.ok) return [];
  if (!Array.isArray(result.results)) return [{ name, result }];
  return result.results.filter((child) => !child.ok).flatMap((child) => failedLeaves(child.name, child));
}

// Infra only when every failed leaf is infra; one code failure makes it code.
export function classifyRun(name, result) {
  const reasons = failedLeaves(name, result).map((leaf) => infraReason(leaf.result));
  const infra = reasons.length > 0 && reasons.every(Boolean);
  return infra ? { failureClass: 'infra', reason: [...new Set(reasons)].join(', ') } : { failureClass: 'code' };
}

// Marks a failed command gate with its class; an infra failure gets the
// `[infra]` prefix (ui-contract) so it does not read as a code error.
export function classified(gate, result, command) {
  if (gate.status !== 'failed') return gate;
  const { failureClass, reason } = classifyRun(command ?? gate.name, result);
  const message = failureClass === 'infra' ? `[infra] ${reason}${gate.message ? `: ${gate.message}` : ''}` : gate.message;
  return { ...gate, ...(message ? { message } : {}), failureClass, ...(command ? { command } : {}) };
}

// Every failed command of a check, one entry per failed leaf (receipt `commands`).
export function failedCommands(check) {
  return (check?.checks ?? []).filter((item) => item.failureClass).flatMap((item) => {
    const leaves = failedLeaves(item.command ?? item.name, item.result);
    if (!leaves.length) return [{ name: item.command ?? item.name, ok: false, failureClass: item.failureClass }];
    return leaves.map((leaf) => ({ name: leaf.name, ok: false, failureClass: infraReason(leaf.result) ? 'infra' : 'code' }));
  });
}

export const isInfra = (check) => check?.failureClass === 'infra';
