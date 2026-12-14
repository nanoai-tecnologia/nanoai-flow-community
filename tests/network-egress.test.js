import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { listFiles } from '../src/core/fs.js';

// The Community edition sends telemetry nowhere. Until now that was a fact
// about the code — there was no collector — which does not stop someone from
// adding one tomorrow without noticing the consequence. This test makes the
// promise verifiable.
//
// The list below is a network-egress BUDGET: every entry needs a reason that is
// not telemetry. Any new file touching the network fails until it is justified
// here, and justifying it means explaining why it is not collection.
const BUDGET = {
  // Remote SCM in the Community (human decision 2026-11-27, umbrella ADR 0012):
  // it turns on only with the user's own credential and only talks to the
  // project's SCM host; not collection, the data goes where the project lives.
  'src/core/scm-http.js': 'PR, CI e review no SCM do proprio projeto (GitHub, GitLab, Bitbucket, Azure DevOps); habilitado por credencial e travado no host do SCM',
  'src/core/scm-credentials.js': 'gh/glab/az so devolvem a credencial que o usuario ja tem; o az pode renovar o token no provedor de identidade; nada do projeto sai',
  'src/core/runtime.js': 'servidor HTTP local: escuta em 127.0.0.1, nao envia',
  'src/core/kernel-update.js': 'consulta a versao publicada no registry; opt-in por --check-update, e o dado que sai e o nome do pacote',
  'src/core/git.js': 'executa o git do projeto; fetch/push vao para o remote que o projeto ja tem configurado',
  'src/core/receipt-sign.js': 'ssh-keygen -Y sign/verify assina e verifica receipts localmente (spec 007 C3); o ssh-keygen nao abre conexao e nada sai da maquina',
  'src/core/org-commands.js': 'ssh-keygen -Y verify confere a assinatura dos pacotes de comando da organizacao antes de o bash-gate aplica-los (GRD-03, reuso do contrato GRD-02); o ssh-keygen nao abre conexao e nada sai da maquina',
  'src/core/cc-hooks.js': 'o hook Stop gerado roda git rev-parse --show-toplevel (raiz do projeto, local) e o nanoctl check do proprio projeto; nada sai da maquina',
};

// Network primitives in Node. `node:http` counts because serving also deserves
// watching — the runtime may only listen on loopback.
const NETWORK = /\bfetch\s*\(|from\s+'node:(https?|net|tls|dgram|dns)'|require\('(https?|net|tls|dgram|dns)'\)/;
// Egress through a child process escapes the check above. Package managers and
// git are on the list: `npm view` and `git push` reach the network just as well
// as a fetch, and that is how kernel-update.js slipped past the first version of
// this test. The catalog runner does not match here because it builds the
// command from data, with no literal binary — what protects it is assertRunnable.
// The SCM CLIs (gh, glab, az) joined with the remote SCM: they hold the user's
// login and `az` may reach the identity provider.
const NETWORK_VIA_PROCESS = /spawn\w*\(\s*['"`](curl|wget|nc|ssh|scp|npm|npx|yarn|pnpm|git|gh|glab|az)\b/;

const root = path.resolve(import.meta.dirname, '..');
const relative = (file) => path.relative(root, file).split(path.sep).join('/');

async function sourceFiles() {
  const files = await listFiles(path.join(root, 'src'));
  return files.filter((file) => file.endsWith('.js'));
}

async function filesTouchingNetwork() {
  const found = [];
  for (const file of await sourceFiles()) {
    const text = await readFile(file, 'utf8');
    if (NETWORK.test(text) || NETWORK_VIA_PROCESS.test(text)) found.push(relative(file));
  }
  return found;
}

test('nenhum módulo novo do core ganha saída de rede sem justificativa', async () => {
  const unjustified = (await filesTouchingNetwork()).filter((rel) => !(rel in BUDGET));
  assert.deepEqual(unjustified, [], `saída de rede sem justificativa no orçamento: ${unjustified.join(', ')}`);
});

test('o orçamento não guarda entradas mortas', async () => {
  const found = new Set(await filesTouchingNetwork());
  const stale = Object.keys(BUDGET).filter((rel) => !found.has(rel));
  assert.deepEqual(stale, [], `entradas do orçamento que não tocam mais rede: ${stale.join(', ')}`);
});

test('o runtime HTTP só escuta em loopback', async () => {
  const text = await readFile(path.join(root, 'src', 'core', 'runtime.js'), 'utf8');
  assert.match(text, /listen\([^)]*'127\.0\.0\.1'/, 'runtime precisa fixar 127.0.0.1');
  assert.doesNotMatch(text, /listen\([^)]*'0\.0\.0\.0'/, 'runtime não pode escutar em todas as interfaces');
});

test('o core não carrega coletor, telemetria nem endpoint de ingestão', async () => {
  const suspicious = [];
  for (const file of await sourceFiles()) {
    const text = await readFile(file, 'utf8');
    // Names that give collection away. The real collector lives in the
    // Intelligence MCP, which is an Enterprise app and is imported by nothing
    // here.
    if (/\b(submitStatistics|sendTelemetry|nanoai_flow\.submit|ingestEndpoint|telemetryUrl)\b/.test(text)) {
      suspicious.push(relative(file));
    }
  }
  assert.deepEqual(suspicious, [], `símbolo de coleta no core Community: ${suspicious.join(', ')}`);
});
