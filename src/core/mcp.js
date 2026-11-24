import { readFileSync } from 'node:fs';
import { toolList, callTool, resolveCall, legacyToolList } from './mcp-tools.js';
import { offeringForTool } from './capabilities.js';
import { detectEdition } from './edition.js';
import { stableOrder } from './concise.js';

export { toolList, callTool, legacyToolList };

const SUPPORTED_PROTOCOLS = new Set(['2024-11-05', '2025-03-26', '2025-06-18']);
const LATEST_PROTOCOL = '2025-06-18';
// Read from the package, not hardcoded: the literal stayed at 1.3.0 through
// three releases, so a client could not tell which engine answered.
const PACKAGE_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

// Spec 007, RF-A3-3: same data, same bytes. Keys go in a stable order with
// the volatile ones (time, duration) last, so two answers share a long prefix.
function content(data) {
  return { content: [{ type: 'text', text: JSON.stringify(stableOrder(data)) }] };
}

function serverInfo(requested) {
  const protocolVersion = SUPPORTED_PROTOCOLS.has(requested) ? requested : LATEST_PROTOCOL;
  return { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'nano-flow', version: PACKAGE_VERSION } };
}

async function callToolResult(root, params) {
  try {
    return content(await callTool(root, params.name, params.arguments));
  } catch (error) {
    return { content: [{ type: 'text', text: String(error?.message ?? error) }], isError: true };
  }
}

// Offering is decided by the legacy tool behind the call, so a consolidated
// tool exposes only the actions of the installed edition.
function legacyName(params = {}) {
  try { return resolveCall(params.name, params.arguments ?? {}).legacy; } catch { return params.name; }
}

function isOffered(name, edition) {
  return edition === 'enterprise' || offeringForTool(name) === 'COMMUNITY';
}

// The tools/list this root's edition serves (also measured by context:mcp-budget).
export function servedToolList(root) {
  const edition = detectEdition(root);
  return toolList((legacy) => isOffered(legacy, edition));
}

export async function dispatch(root, request) {
  const edition = detectEdition(root);
  if (request.method === 'initialize') return serverInfo(request.params?.protocolVersion);
  if (request.method === 'ping') return {};
  if (request.method === 'tools/list') return { tools: servedToolList(root) };
  if (request.method === 'tools/call') {
    if (!isOffered(legacyName(request.params), edition)) {
      return { content: [{ type: 'text', text: `${request.params?.name}: recurso da edição Enterprise. Instale o overlay para habilitar — https://nanoai.com.br` }], isError: true };
    }
    return callToolResult(root, request.params);
  }
  const error = new Error(`Method not found: ${request.method}`);
  error.code = -32601;
  throw error;
}

function reply(id, payload) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n');
}

async function handleLine(root, line) {
  if (!line.trim()) return;
  let request;
  try { request = JSON.parse(line); } catch { return; }
  const notification = request.id === undefined || request.id === null;
  try {
    const result = await dispatch(root, request);
    if (!notification) reply(request.id, { result });
  } catch (error) {
    if (!notification) reply(request.id, { error: { code: error.code ?? -32000, message: error.message } });
  }
}

export function startMcp(root) {
  process.stdin.setEncoding('utf8');
  let buffer = '';
  let queue = Promise.resolve();
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) queue = queue.then(() => handleLine(root, line));
  });
}
