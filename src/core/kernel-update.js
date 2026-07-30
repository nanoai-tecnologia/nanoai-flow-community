import path from 'node:path';
import { spawn } from 'node:child_process';
import { readText, exists } from './fs.js';

// Knowing a new version exists is information, not conformance: it goes in a
// separate doctor field and never touches the score. The network is opt-in and
// fail-open — the kernel requires no token of its own; npm view reuses the auth
// the project already has.

const PACKAGE_NAME = 'nano-flow';

function parts(version) {
  return String(version ?? '').trim().replace(/^v/, '').split('.').map((value) => Number.parseInt(value, 10) || 0);
}

export function compareSemver(a, b) {
  const left = parts(a);
  const right = parts(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff) return diff > 0 ? 1 : -1;
  }
  return 0;
}

async function installedVersion(root) {
  const file = path.join(root, 'node_modules', ...PACKAGE_NAME.split('/'), 'package.json');
  if (!(await exists(file))) return null;
  try {
    return JSON.parse(await readText(file)).version ?? null;
  } catch {
    return null;
  }
}

function npmViewLatest(root) {
  return new Promise((resolve) => {
    const child = spawn('npm', ['view', PACKAGE_NAME, 'version'], { cwd: root, shell: true });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? stdout.trim() || null : null));
  });
}

async function latestVersion(root, options) {
  if (!options.checkUpdate) return null;
  try {
    return (await (options.fetchLatest ?? npmViewLatest)(root)) ?? null;
  } catch {
    return null;
  }
}

export async function checkKernelUpdate(root, options = {}) {
  const installed = await installedVersion(root);
  if (!installed) return null;
  const latest = await latestVersion(root, options);
  return { installed, latest, updateAvailable: Boolean(latest) && compareSemver(latest, installed) > 0 };
}

export function renderUpdateNotice(update) {
  if (!update?.updateAvailable) return null;
  return [
    `Kernel desatualizado: instalada ${update.installed} → disponível ${update.latest}.`,
    `Protocolo: pergunte ao usuário se deseja atualizar. Se sim: instale ${PACKAGE_NAME}@latest e rode \`nanoctl sync --apply\` para trazer os templates novos.`
  ].join('\n');
}
