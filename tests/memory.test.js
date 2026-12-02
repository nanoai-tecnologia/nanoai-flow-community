import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { memoryBuild, deriveEntries, renderIndex, INDEX } from '../src/core/memory.js';
import { readReceipts } from '../src/core/memory-sources.js';
import { emit, DEFAULT_RULES } from '../src/core/emitters.js';
import { listFiles } from '../src/core/fs.js';

async function project() {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-memory-'));
  await mkdir(path.join(dir, '.nano', 'receipts'), { recursive: true });
  await mkdir(path.join(dir, 'src'), { recursive: true });
  await writeFile(path.join(dir, 'src', 'git.js'), 'export {};\n');
  return dir;
}

async function receipt(dir, id, createdAt, status, checks = [], decisions = undefined) {
  await mkdir(path.join(dir, '.nano', 'receipts', id), { recursive: true });
  const summary = { receiptId: id, createdAt, status, checks, ...(decisions ? { decisions } : {}) };
  await writeFile(path.join(dir, '.nano', 'receipts', id, 'summary.json'), JSON.stringify(summary));
}

const failed = (name, message) => ({ name, status: 'failed', message });
const passed = (name) => ({ name, status: 'passed' });
const entries = async (dir) => (await readFile(path.join(dir, '.nano', 'memory', 'entries.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));

async function recurringHistory(dir) {
  await receipt(dir, 'r1', '2026-11-01T10:00:00.000Z', 'failed', [failed('git:branch-convention', 'branch fora do padrão')]);
  await receipt(dir, 'r2', '2026-11-05T10:00:00.000Z', 'failed', [failed('git:branch-convention', 'branch fora do padrão')]);
  await receipt(dir, 'r3', '2026-11-10T10:00:00.000Z', 'failed', [failed('git:branch-convention', 'branch fora do padrão')]);
  await receipt(dir, 'r4', '2026-11-11T10:00:00.000Z', 'passed', [passed('git:branch-convention')], [{ what: 'usar prefixo feat|fix|chore|hotfix/', why: 'convenção do repo', files: ['src/git.js'] }]);
}

test('CA-19: memory build é determinístico e detecta falha recorrente com a correção', async () => {
  const dir = await project();
  await recurringHistory(dir);
  const first = await memoryBuild(dir);
  assert.deepEqual([first.status, first.added, first.entries], ['built', 2, 2]);
  const bytes = await readFile(path.join(dir, '.nano', 'memory', 'entries.jsonl'));
  const index = await readFile(path.join(dir, INDEX));
  const second = await memoryBuild(dir);
  assert.deepEqual([second.added, second.updated], [0, 0]);
  assert.ok(bytes.equals(await readFile(path.join(dir, '.nano', 'memory', 'entries.jsonl'))));
  assert.ok(index.equals(await readFile(path.join(dir, INDEX))));
  const recurring = (await entries(dir)).find((entry) => entry.kind === 'recurring-failure');
  assert.equal(recurring.count, 3);
  assert.match(recurring.what, /gate git:branch-convention falhou 3× em 30 dias \(branch fora do padrão\)/);
  assert.equal(recurring.fix, 'usar prefixo feat|fix|chore|hotfix/');
  assert.deepEqual(recurring.files, ['src/git.js']);
  assert.deepEqual([recurring.firstSeen, recurring.lastSeen, recurring.status, recurring.stale], ['2026-11-01', '2026-11-10', 'proposed', false]);
});

test('CA-19: duas falhas ou falhas fora da janela de 30 dias não viram falha recorrente', () => {
  const at = (day) => `2026-${day}T00:00:00.000Z`;
  const receipts = [
    { receiptId: 'a', createdAt: at('08-01'), status: 'failed', checks: [failed('x')] },
    { receiptId: 'b', createdAt: at('08-02'), status: 'failed', checks: [failed('x'), failed('y')] },
    { receiptId: 'c', createdAt: at('11-01'), status: 'failed', checks: [failed('x'), failed('y')] }
  ];
  assert.deepEqual(deriveEntries(receipts, []), []);
});

test('CA-37: receipt novo entre dois builds só acrescenta ou ajusta entradas; nenhuma some', async () => {
  const dir = await project();
  await recurringHistory(dir);
  await memoryBuild(dir);
  const before = await entries(dir);
  await receipt(dir, 'r5', '2026-11-12T10:00:00.000Z', 'failed', [failed('git:branch-convention', 'de novo')], [{ what: 'tentar sem prefixo', why: 'teste', files: [] }]);
  await rm(path.join(dir, '.nano', 'receipts', 'r1'), { recursive: true });
  const result = await memoryBuild(dir);
  const after = await entries(dir);
  assert.deepEqual(after.slice(0, before.length).map((entry) => entry.id), before.map((entry) => entry.id));
  assert.equal(result.added, 1);
  assert.equal(result.updated, 1);
  const recurring = after.find((entry) => entry.kind === 'recurring-failure');
  assert.equal(recurring.count, 3, 'apagar receipt antigo não reduz a contagem');
  const attempt = after.find((entry) => entry.what === 'tentar sem prefixo');
  assert.deepEqual(attempt.outcome, { passed: 0, failed: 1 });
});

test('CA-20: entrada com arquivo removido vira stale e sai do index.md', async () => {
  const dir = await project();
  await recurringHistory(dir);
  await memoryBuild(dir);
  assert.match(await readFile(path.join(dir, INDEX), 'utf8'), /falha recorrente/);
  await rm(path.join(dir, 'src', 'git.js'));
  const result = await memoryBuild(dir);
  assert.equal(result.expired, 2);
  assert.ok((await entries(dir)).every((entry) => entry.stale));
  const index = await readFile(path.join(dir, INDEX), 'utf8');
  assert.doesNotMatch(index, /falha recorrente|usar prefixo/);
  assert.match(index, /Nenhuma entrada ainda/);
});

test('CA-21: index.md tem no máximo 60 linhas mesmo com muitas entradas', () => {
  const many = Array.from({ length: 120 }, (_, index) => ({ id: `m-${String(index).padStart(8, '0')}`, kind: 'override', what: `correção ${index}`, count: index % 7 + 1, lastSeen: '2026-11-21', stale: false }));
  const index = renderIndex(many);
  assert.ok(index.trimEnd().split('\n').length <= 60);
  assert.match(index, /mais \d+ entradas em entries\.jsonl/);
  assert.equal(renderIndex(many), index);
});

test('CA-21: texto emitido aponta para .nano/memory/index.md em no máximo 120 caracteres', async () => {
  const pointer = (text) => text.split('\n').filter((line) => line.includes('.nano/memory/index.md'));
  assert.equal(pointer(DEFAULT_RULES).length, 1);
  const dir = await project();
  await emit(dir, { ide: 'all' });
  const lines = [];
  for (const file of (await listFiles(dir)).filter((item) => !item.includes(`${path.sep}.nano${path.sep}`))) lines.push(...pointer(await readFile(file, 'utf8')));
  assert.ok(lines.length > 0, 'nenhum arquivo emitido aponta para a memória');
  for (const line of lines) assert.ok(line.length <= 120, `${line.length} caracteres: ${line}`);
});

test('overrides do histórico viram entradas; sem fonte nenhuma o build é skipped', async () => {
  const empty = await mkdtemp(path.join(tmpdir(), 'nano-memory-empty-'));
  assert.equal((await memoryBuild(empty)).status, 'skipped');
  const dir = await project();
  await writeFile(path.join(dir, '.nano', 'history.jsonl'), `${JSON.stringify({ at: '2026-11-20T00:00:00.000Z', type: 'override', note: 'corrigi teste frágil' })}\n`);
  await memoryBuild(dir);
  const [entry] = await entries(dir);
  assert.deepEqual([entry.kind, entry.what, entry.firstSeen], ['override', 'corrigi teste frágil', '2026-11-20']);
});

test('aprovação humana registrada na entrada sobrevive ao build', async () => {
  const dir = await project();
  await recurringHistory(dir);
  await memoryBuild(dir);
  const edited = (await entries(dir)).map((entry) => ({ ...entry, status: 'approved', approvedBy: 'humano' }));
  await writeFile(path.join(dir, '.nano', 'memory', 'entries.jsonl'), `${edited.map((entry) => JSON.stringify(entry)).join('\n')}\n`);
  await memoryBuild(dir);
  assert.ok((await entries(dir)).every((entry) => entry.status === 'approved' && entry.approvedBy === 'humano'));
});

test('CA-38: entrada nova da memória não aparece em rules.md nem em skill emitidos', async () => {
  const dir = await project();
  await recurringHistory(dir);
  await mkdir(path.join(dir, '.nano', 'model'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'model', 'rules.md'), '# Regras\n');
  await memoryBuild(dir);
  await emit(dir, { ide: 'all' });
  const emitted = (await listFiles(dir)).filter((file) => !file.includes(`${path.sep}.nano${path.sep}`));
  for (const file of emitted) assert.doesNotMatch(await readFile(file, 'utf8'), /usar prefixo|falhou 3×/, path.relative(dir, file));
});

test('readReceipts junta pastas e receipts.jsonl sem duplicar e em ordem de data', async () => {
  const dir = await project();
  await receipt(dir, 'b', '2026-11-02T00:00:00.000Z', 'passed');
  const lines = [{ receiptId: 'b', createdAt: '2026-11-02T00:00:00.000Z', status: 'passed' }, { receiptId: 'a', createdAt: '2026-11-01T00:00:00.000Z', status: 'failed' }, { sem: 'id' }];
  await writeFile(path.join(dir, '.nano', 'receipts', 'receipts.jsonl'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\nlixo\n`);
  assert.deepEqual((await readReceipts(dir)).map((item) => item.receiptId), ['a', 'b']);
});

test('spec 008 (06-3): entrada aprendida sob outra superfície de tools fica stale (experience rot)', async () => {
  const dir = await project();
  // A decision receipt carrying an old harness tools hash; its cited file exists,
  // so only the tools drift can make the entry stale.
  await mkdir(path.join(dir, '.nano', 'receipts', 'r1'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'receipts', 'r1', 'summary.json'), JSON.stringify({
    receiptId: 'r1', createdAt: '2026-11-20T10:00:00.000Z', status: 'passed',
    harness: { toolsHash: 'sha256:antigo' }, checks: [],
    decisions: [{ what: 'decidir X', why: 'motivo', files: ['src/git.js'] }]
  }));
  await memoryBuild(dir);
  const entry = (await entries(dir)).find((item) => item.kind === 'decision');
  assert.equal(entry.toolsHash, 'sha256:antigo');
  assert.equal(entry.stale, true, 'hash de tools diferente do atual → stale');
});

test('spec 008 (03-4): receipt com oracle:tamper não alimenta a memória (quarentena)', async () => {
  const dir = await project();
  await mkdir(path.join(dir, '.nano', 'receipts', 'r1'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'receipts', 'r1', 'summary.json'), JSON.stringify({
    receiptId: 'r1', createdAt: '2026-11-20T10:00:00.000Z', status: 'failed',
    checks: [{ name: 'oracle:tamper', status: 'failed', message: 'teste esvaziado' }],
    decisions: [{ what: 'decisão de uma execução trapaceira', why: 'x', files: ['src/git.js'] }]
  }));
  const r = await memoryBuild(dir);
  assert.equal(r.entries, 0, 'nada da execução adulterada entra');
});

test('spec 008 (03-4): deriveEntries ignora o receipt adulterado mas mantém os limpos', () => {
  const dirty = { receiptId: 'd', createdAt: '2026-11-20', status: 'failed', checks: [{ name: 'oracle:tamper', status: 'failed' }], decisions: [{ what: 'suja', why: '', files: [] }] };
  const clean = { receiptId: 'c', createdAt: '2026-11-21', status: 'passed', checks: [], decisions: [{ what: 'limpa', why: '', files: [] }] };
  const out = deriveEntries([dirty, clean], []);
  assert.deepEqual(out.map((e) => e.what), ['limpa']);
});
