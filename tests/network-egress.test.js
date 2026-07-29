import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { listFiles } from '../src/core/fs.js';

// A Community nao envia metrica para lugar nenhum. Ate aqui isso era um fato
// sobre o codigo — nao havia coletor —, o que nao impede alguem adicionar um
// amanha sem perceber a consequencia. Este teste torna a promessa verificavel.
//
// A lista abaixo e um ORCAMENTO de saida de rede: cada entrada precisa de um
// motivo que nao seja telemetria. Qualquer arquivo novo que toque rede reprova
// ate ser justificado aqui, e justificar exige explicar por que nao e coleta.
const ORCAMENTO = {
  'src/core/remote-adapters.js': 'change request no SCM escolhido pelo projeto; oferta Professional, e o destino e o SCM do cliente',
  'src/core/runtime.js': 'servidor HTTP local: escuta em 127.0.0.1, nao envia',
  'src/core/kernel-update.js': 'consulta a versao publicada no registry; opt-in por --check-update, e o dado que sai e o nome do pacote',
  'src/core/git.js': 'executa o git do projeto; fetch/push vao para o remote que o projeto ja tem configurado',
};

// Primitivas de rede em Node. `node:http` entra porque servir tambem exige
// vigilancia — o runtime so pode escutar em loopback.
const REDE = /\bfetch\s*\(|from\s+'node:(https?|net|tls|dgram|dns)'|require\('(https?|net|tls|dgram|dns)'\)/;
// Saida por processo filho escapa da checagem acima. Gerenciador de pacote e
// git entram na lista: `npm view` e `git push` alcancam a rede tao bem quanto
// um fetch, e foi assim que kernel-update.js passou despercebido na primeira
// versao deste teste. O runner do catalogo nao cai aqui porque monta o comando
// a partir de dado, sem binario literal — quem o protege e o assertRunnable.
const REDE_POR_PROCESSO = /spawn\w*\(\s*['"`](curl|wget|nc|ssh|scp|npm|npx|yarn|pnpm|git)\b/;

const raiz = path.resolve(import.meta.dirname, '..');
const relativo = (file) => path.relative(raiz, file).split(path.sep).join('/');

async function arquivosDeCodigo() {
  const files = await listFiles(path.join(raiz, 'src'));
  return files.filter((file) => file.endsWith('.js'));
}

test('nenhum modulo novo do core ganha saida de rede sem justificativa', async () => {
  const encontrados = [];
  for (const file of await arquivosDeCodigo()) {
    const texto = await readFile(file, 'utf8');
    if (REDE.test(texto) || REDE_POR_PROCESSO.test(texto)) encontrados.push(relativo(file));
  }
  const naoJustificados = encontrados.filter((rel) => !(rel in ORCAMENTO));
  assert.deepEqual(naoJustificados, [], `saida de rede sem justificativa no orcamento: ${naoJustificados.join(', ')}`);
});

test('o orcamento nao guarda entradas mortas', async () => {
  const encontrados = new Set();
  for (const file of await arquivosDeCodigo()) {
    const texto = await readFile(file, 'utf8');
    if (REDE.test(texto) || REDE_POR_PROCESSO.test(texto)) encontrados.add(relativo(file));
  }
  const obsoletas = Object.keys(ORCAMENTO).filter((rel) => !encontrados.has(rel));
  assert.deepEqual(obsoletas, [], `entradas do orcamento que nao tocam mais rede: ${obsoletas.join(', ')}`);
});

test('o runtime HTTP so escuta em loopback', async () => {
  const texto = await readFile(path.join(raiz, 'src', 'core', 'runtime.js'), 'utf8');
  assert.match(texto, /listen\([^)]*'127\.0\.0\.1'/, 'runtime precisa fixar 127.0.0.1');
  assert.doesNotMatch(texto, /listen\([^)]*'0\.0\.0\.0'/, 'runtime nao pode escutar em todas as interfaces');
});

test('o core nao carrega coletor, telemetria nem endpoint de ingestao', async () => {
  const suspeitos = [];
  for (const file of await arquivosDeCodigo()) {
    const texto = await readFile(file, 'utf8');
    // Nomes que denunciam coleta. O coletor de verdade vive no Intelligence MCP,
    // que e app Professional e nao e importado por nada daqui.
    if (/\b(submitStatistics|sendTelemetry|nanoai_flow\.submit|ingestEndpoint|telemetryUrl)\b/.test(texto)) {
      suspeitos.push(relativo(file));
    }
  }
  assert.deepEqual(suspeitos, [], `simbolo de coleta no core Community: ${suspeitos.join(', ')}`);
});
