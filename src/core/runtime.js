import http from 'node:http';
import crypto from 'node:crypto';
import { detectProject } from './detect.js';
import { listCommands } from './commands.js';
import { runCommand } from './runner.js';
import { runCheck, receiptCheck } from './checks.js';
import { generateReceipt } from './receipt.js';
import { createWorkItem, decomposeWorkItem } from './work-items.js';
import { createChangeRequest } from './scm.js';
import { createSpec, listSpecs } from './specs.js';
import { createAdr } from './adr.js';
import { trace } from './trace.js';
import { accept } from './accept.js';

async function readBody(request) {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function send(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(data, null, 2));
}

// The receipt always records a check run here: a `check` in the request body
// is ignored, so an HTTP caller cannot hand in a forged result.
async function receiptRoute(root, body) {
  const { check: _ignored, ...options } = body ?? {};
  return generateReceipt(root, { ...options, check: await receiptCheck(root, options) });
}

async function route(root, url, request) {
  if (url.pathname === '/project') return detectProject(root);
  if (url.pathname === '/commands') return listCommands(root);
  if (url.pathname === '/commands/run') return runCommand(root, (await readBody(request)).name);
  if (url.pathname === '/trace') return trace(root, await readBody(request));
  if (url.pathname === '/accept') return accept(root, await readBody(request));
  if (url.pathname === '/check') return runCheck(root, await readBody(request));
  if (url.pathname === '/receipt') return receiptRoute(root, await readBody(request));
  if (url.pathname === '/work-items') return workItemRoute(root, await readBody(request));
  if (url.pathname === '/work-items/decompose') return decomposeRoute(root, await readBody(request));
  if (url.pathname === '/change-requests') return createChangeRequest(root, 'local', await readBody(request));
  if (url.pathname === '/specs' && request.method === 'POST') return createSpec(root, (await readBody(request)).name);
  if (url.pathname === '/specs') return listSpecs(root);
  if (url.pathname === '/adr') return createAdr(root, (await readBody(request)).title);
  return null;
}

function workItemRoute(root, body) {
  return createWorkItem(root, body.title, { spec: body.spec, milestone: body.milestone, body: body.body });
}

function decomposeRoute(root, body) {
  return decomposeWorkItem(root, body.title, { spec: body.spec });
}

export function resolveToken() {
  return process.env.NANO_RUNTIME_TOKEN || crypto.randomBytes(24).toString('hex');
}

function authorized(request, token) {
  return request.headers.authorization === `Bearer ${token}`;
}

async function handle(root, token, request, response) {
  try {
    const url = new URL(request.url, `http://${request.headers.host ?? '127.0.0.1'}`);
    if (url.pathname === '/health') return send(response, 200, { ok: true });
    if (!authorized(request, token)) return send(response, 401, { error: 'unauthorized', hint: 'Envie o header: Authorization: Bearer <token>' });
    const data = await route(root, url, request);
    if (!data) return send(response, 404, { error: 'not_found' });
    return send(response, 200, data);
  } catch (error) {
    return send(response, 500, { error: error.message, code: error.code ?? 'NANO_RUNTIME_ERROR' });
  }
}

export function startRuntime(root, port = 7844, token = resolveToken()) {
  const server = http.createServer((request, response) => handle(root, token, request, response));
  server.listen(port, '127.0.0.1', () => {
    console.log(`Nano runtime: http://127.0.0.1:${server.address().port}`);
    console.log(`Token: ${token}`);
    console.log('Use o header: Authorization: Bearer <token> (ou defina NANO_RUNTIME_TOKEN).');
  });
  return server;
}
