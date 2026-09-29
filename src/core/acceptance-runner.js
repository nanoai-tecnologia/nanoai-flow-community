import { listCommands } from './commands.js';
import { runCommand } from './runner.js';

function timedOut(result) {
  return Boolean(result.timedOut || result.results?.some((item) => item.timedOut));
}

function exitCode(result) {
  return result.code ?? result.results?.find((item) => !item.ok)?.code ?? null;
}

function executionEvidence(commandRef, result) {
  const timeout = timedOut(result);
  return {
    status: timeout ? 'timeout' : result.ok ? 'verified' : 'failed',
    ok: result.ok && !timeout,
    commandRef,
    exitCode: exitCode(result),
    signal: result.signal ?? result.results?.find((item) => item.signal)?.signal ?? null,
    timedOut: timeout
  };
}

export async function runAcceptanceCommand(root, commandRef, options = {}) {
  if (!commandRef) return { status: 'missing-test', ok: false, commandRef: null };
  const commands = await listCommands(root);
  if (!commands[commandRef]) return { status: 'missing-test', ok: false, commandRef };
  if (options.execute === false) return { status: 'declared', ok: true, commandRef };
  try {
    return executionEvidence(commandRef, await runCommand(root, commandRef, { memo: options.memo }));
  } catch (error) {
    return { status: 'error', ok: false, commandRef, error: error.message };
  }
}
