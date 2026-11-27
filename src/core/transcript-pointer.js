import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { readText } from './fs.js';

// The Stop hook (cc-hooks.js) records { path, session, at } of the host
// transcript here, so the receipt reads usage without --usage-from. The file
// sits in the agent's workspace and is untrusted: it is followed only to a
// `.jsonl` named after its session, inside a host transcript root, and of the
// running session when the host exports it (CLAUDE_CODE_SESSION_ID). Anything
// else is refused with a reason and never read.

export const TRANSCRIPT_POINTER = '.nano/state/transcript.json';
const SESSION = /^[\w-]{8,128}$/;

function transcriptRoots(env = process.env) {
  const home = os.homedir();
  return [path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects'), path.join(env.CODEX_HOME || path.join(home, '.codex'), 'sessions')];
}

async function readPointer(root) {
  try {
    return JSON.parse(await readText(path.join(root, TRANSCRIPT_POINTER)));
  } catch {
    return null;
  }
}

async function insideRoots(file) {
  const real = await fs.realpath(file).catch(() => null);
  for (const dir of real ? transcriptRoots() : []) {
    const base = await fs.realpath(dir).catch(() => null);
    const rel = base ? path.relative(base, real) : '';
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return true;
  }
  return false;
}

function pointerIssue(pointer) {
  if (typeof pointer.path !== 'string' || typeof pointer.session !== 'string' || !SESSION.test(pointer.session)) return 'ponteiro do hook Stop inválido';
  if (path.extname(pointer.path) !== '.jsonl' || !path.basename(pointer.path).includes(pointer.session)) return 'ponteiro do hook Stop não aponta o transcript .jsonl da sessão';
  const current = process.env.CLAUDE_CODE_SESSION_ID;
  return current && current !== pointer.session ? 'ponteiro do hook Stop é de outra sessão' : null;
}

/** null without a pointer; { reason } when refused; { file, provenance } otherwise. */
export async function hostTranscript(root) {
  const pointer = await readPointer(root);
  if (!pointer || typeof pointer !== 'object') return null;
  const issue = pointerIssue(pointer) ?? ((await insideRoots(pointer.path)) ? null : 'transcript do hook Stop fora da raiz de transcripts do host');
  if (issue) return { reason: issue };
  return { file: pointer.path, provenance: { via: 'stop-hook', sessionId: pointer.session, recordedAt: typeof pointer.at === 'string' ? pointer.at : null } };
}
