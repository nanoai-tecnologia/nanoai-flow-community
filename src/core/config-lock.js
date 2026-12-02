import path from 'node:path';
import { createHash } from 'node:crypto';
import { readText, writeText, exists } from './fs.js';
import { emittedTargets } from './emitters.js';
import { ruleEnabled } from './policy.js';

// Spec 008 08-6 (RF-SUP-4, supply chain). A lockfile pins the config the engine
// emits for the agent (host rules, CLAUDE.md/AGENTS.md, skills, gate scripts) by
// SHA-256, plus the MCP servers it declares. `nanoctl emit` writes it; the gate
// `context:lockfile` fails when the current emission no longer matches the locked
// fingerprint, so a change to rules.md or a skill cannot land unreviewed. The
// companion gate `context:mcp-version` fails on an MCP server a launcher would
// fetch from a registry without a pinned version (npx pkg@latest and the like).

const LOCK = (root) => path.join(root, '.nano', 'config.lock');
const LOCK_VERSION = 1;
// Normalize line endings so the fingerprint is stable across OSes (a CRLF
// checkout on Windows and an LF one on Linux emit the same config).
const normalize = (content) => (Buffer.isBuffer(content) ? content : Buffer.from(content.replace(/\r\n?/g, '\n')));
const sha = (content) => createHash('sha256').update(normalize(content)).digest('hex');
const slash = (file) => file.split(path.sep).join('/');
const sortObj = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : 1)));

// Launchers that resolve and run a package from a registry at start time.
const DLX = new Set(['npx', 'npx.cmd', 'pnpm', 'pnpm.cmd', 'yarn', 'bunx', 'uvx', 'pipx']);
const DROP = new Set(['-y', '--yes', 'dlx', 'run', 'exec', '--package', '-p']);

function pinnedPackage(args) {
  const pkg = args.filter((arg) => typeof arg === 'string' && !DROP.has(arg)).find((arg) => !arg.startsWith('-'));
  if (!pkg) return null;
  const at = pkg.lastIndexOf('@');
  const version = at > 0 ? pkg.slice(at + 1) : '';
  return { spec: pkg, pinned: Boolean(version) && version !== 'latest' && !/^[\^~*>=<]/.test(version) };
}

function serverPin(server) {
  if (server && typeof server.url === 'string') return { pinned: true, spec: server.url };
  const command = typeof server?.command === 'string' ? server.command : '';
  if (!DLX.has(command)) return { pinned: true, spec: command }; // local binary, not fetched
  const found = pinnedPackage(Array.isArray(server?.args) ? server.args : []);
  return found ? { pinned: found.pinned, spec: found.spec } : { pinned: true, spec: command };
}

async function readMcp(root) {
  const file = path.join(root, '.mcp.json');
  if (!(await exists(file))) return {};
  try { return JSON.parse(await readText(file)).mcpServers ?? {}; } catch { return {}; }
}

export async function configDigest(root) {
  const files = {};
  for (const target of await emittedTargets(root)) {
    files[slash(target.file)] = sha(target.content);
  }
  const servers = await readMcp(root);
  const mcp = Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, { ...serverPin(server) }]));
  return { version: LOCK_VERSION, files: sortObj(files), mcp: sortObj(mcp) };
}

export async function writeConfigLock(root) {
  const digest = await configDigest(root);
  await writeText(LOCK(root), `${JSON.stringify(digest, null, 2)}\n`);
  return { file: '.nano/config.lock', files: Object.keys(digest.files).length, servers: Object.keys(digest.mcp).length };
}

function diffFiles(locked, current) {
  const findings = [];
  for (const [file, hash] of Object.entries(current.files ?? {})) {
    if (!(file in (locked.files ?? {}))) findings.push({ file, kind: 'fora do lockfile' });
    else if (locked.files[file] !== hash) findings.push({ file, kind: 'config emitida mudou sem relock' });
  }
  for (const file of Object.keys(locked.files ?? {})) {
    if (!(file in (current.files ?? {}))) findings.push({ file, kind: 'no lockfile mas náo mais emitido' });
  }
  return findings;
}

export async function lockGate(root, quality) {
  if (!ruleEnabled(quality, 'context_lockfile', true)) return { name: 'context:lockfile', status: 'passed' };
  if (!(await exists(LOCK(root)))) return { name: 'context:lockfile', status: 'passed', message: 'sem .nano/config.lock: rode nanoctl emit' };
  let locked;
  try { locked = JSON.parse(await readText(LOCK(root))); } catch { return { name: 'context:lockfile', status: 'failed', message: '.nano/config.lock ilegível; rode nanoctl emit' }; }
  const findings = diffFiles(locked, await configDigest(root));
  const fix = findings.length ? 'rode `nanoctl emit` para refazer o lockfile e reveja o diff' : undefined;
  return { name: 'context:lockfile', status: findings.length ? 'failed' : 'passed', findings, fix };
}

export async function mcpVersionGate(root, quality) {
  if (!ruleEnabled(quality, 'context_mcp_version', true)) return { name: 'context:mcp-version', status: 'passed' };
  const servers = await readMcp(root);
  const findings = Object.entries(servers).map(([name, server]) => ({ server: name, ...serverPin(server) }))
    .filter((entry) => !entry.pinned).map((entry) => ({ server: entry.server, spec: entry.spec, kind: 'MCP sem versáo fixa' }));
  const fix = findings.length ? 'fixe a versáo do pacote (ex.: pkg@1.2.3) no .mcp.json' : undefined;
  return { name: 'context:mcp-version', status: findings.length ? 'failed' : 'passed', findings, fix };
}
