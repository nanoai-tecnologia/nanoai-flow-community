import path from 'node:path';
import { promises as fs } from 'node:fs';
import { writeText } from './fs.js';
import { hooksDir } from './git.js';

const PRE_COMMIT = `#!/usr/bin/env sh
# Nano Flow — pre-commit gate. Bloqueia commit se o check falhar.
unset $(git rev-parse --local-env-vars 2>/dev/null)
nanoctl check --skip-project-commands || {
  echo "nano: check falhou. Corrija antes de commitar (ou use git commit --no-verify sob sua responsabilidade)." >&2
  exit 1
}
`;

const PRE_PUSH = `#!/usr/bin/env sh
# Nano Flow — pre-push gate. Roda a validação completa antes do push.
unset $(git rev-parse --local-env-vars 2>/dev/null)
nanoctl check || {
  echo "nano: check completo falhou. Push bloqueado." >&2
  exit 1
}
`;

export async function installHooks(root) {
  const dir = await hooksDir(root);
  if (!dir) throw new Error('não é um repositório git (rode git init antes de nanoctl hooks install)');
  const installed = [];
  for (const [name, body] of [['pre-commit', PRE_COMMIT], ['pre-push', PRE_PUSH]]) {
    const file = path.join(dir, name);
    await writeText(file, body);
    await fs.chmod(file, 0o755).catch(() => {});
    installed.push(`.git/hooks/${name}`);
  }
  return { installed };
}
