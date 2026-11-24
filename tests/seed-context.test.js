import test from 'node:test';
import assert from 'node:assert/strict';
import { startFlow } from '../src/core/flow.js';
import { start } from '../src/core/start.js';
import { seedContext, SEED_BUDGET_TOKENS } from '../src/core/seed-context.js';
import { flowProject, readyIssue, put } from './flow-fixture.js';

// Spec 007, B4: seed context of start (CA-B4-1..CA-B4-3 of wave-b/B-entrada.md).

const ISSUE = 'ISSUE-1';
const MARK = 'CONTEUDO-' + 'INTEIRO';

async function seedProject({ files = ['src/a.js'], title = 'Ajuste de texto', budget } = {}) {
  const root = await flowProject({ issue: readyIssue({ title, files }), git: false });
  if (budget) await put(root, '.nano/project.yml', `name: x\ngraph:\n  seed_budget_tokens: ${budget}\n`);
  await put(root, 'src/a.js', `import { b } from './b.js';\nimport { big } from './big.js';\n// ${MARK}\nexport const a = b + big;\n`);
  await put(root, 'src/b.js', "import { c } from './c.js';\nexport const b = c;\n");
  await put(root, 'src/c.js', 'export const c = 1;\n');
  await put(root, 'src/d.js', "import { a } from './a.js';\nexport const d = a;\n");
  await put(root, 'src/big.js', `export const big = 1;\n// ${'x'.repeat(4000)}\n`);
  await put(root, 'src/pagamento.js', 'export const pagar = () => 1;\n');
  await put(root, 'tests/a.test.js', "import { a } from '../src/a.js';\nconsole.log(a);\n");
  return root;
}

test('CA-B4-1: seed traz declarados, testes que cobrem e vizinhos na ordem, dentro do orçamento', async () => {
  const root = await seedProject({ budget: 200 });
  const { seed } = await startFlow(root, { issueId: ISSUE, detail: 'full' });
  assert.equal(seed.budgetTokens, 200);
  assert.deepEqual(seed.files.map((item) => item.path), ['src/a.js', 'tests/a.test.js', 'src/b.js', 'src/d.js', 'src/c.js']);
  assert.deepEqual(seed.files.map((item) => item.group), ['declarado', 'teste', 'vizinho', 'vizinho', 'vizinho-2']);
  assert.match(seed.files.find((item) => item.path === 'src/b.js').reason, /importado por src\/a\.js/);
  assert.match(seed.files.find((item) => item.path === 'src/d.js').reason, /importa src\/a\.js/);
  assert.deepEqual(seed.omitted.map((item) => item.path), ['src/big.js']);
  assert.match(seed.omitted[0].reason, /^orçamento/);
  assert.ok(seed.tokens <= seed.budgetTokens);
  assert.equal(seed.tokens, seed.files.reduce((sum, item) => sum + Math.ceil(item.bytes / 4), 0));
});

test('CA-B4-2: concise traz só caminho, bytes e motivo; full traz a regra de ordem; nunca o conteúdo', async () => {
  const root = await seedProject();
  const concise = await startFlow(root, { issueId: ISSUE });
  assert.equal(concise.seed.order, undefined);
  for (const item of concise.seed.files) assert.deepEqual(Object.keys(item).sort(), ['bytes', 'path', 'reason']);
  const full = await startFlow(root, { issueId: ISSUE, detail: 'full' });
  assert.ok(Array.isArray(full.seed.order) && full.seed.order.length >= 3);
  assert.equal(full.seed.budgetTokens, SEED_BUDGET_TOKENS, 'padrão de 8K tokens');
  assert.ok(full.seed.files.some((item) => item.path === 'src/big.js'), 'com o orçamento padrão o arquivo grande entra inteiro');
  assert.ok(!JSON.stringify(full).includes(MARK), 'conteúdo dos arquivos nunca vai na resposta');
});

test('CA-B4-3: mesma árvore e mesma issue devolvem a mesma seed', async () => {
  const root = await seedProject();
  const first = await start(root, { issueId: ISSUE, write: false });
  const second = await start(root, { issueId: ISSUE, write: false });
  assert.equal(JSON.stringify(first.seed), JSON.stringify(second.seed));
});

test('CA-B4-3: sem arquivo declarado, cai nos prováveis pelo caminho; sem nenhum, seed vazia com motivo', async () => {
  const probable = await seedProject({ files: [], title: 'Corrigir pagamento duplicado' });
  const { seed } = await start(probable, { issueId: ISSUE, write: false });
  assert.equal(seed.files[0].path, 'src/pagamento.js');
  assert.match(seed.files[0].reason, /^provável/);
  const none = await seedProject({ files: [], title: 'Revisar' });
  const empty = await seedContext(none, { title: 'Revisar', acceptanceCriteria: [], files: [], changeRequests: [] });
  assert.deepEqual(empty.files, []);
  assert.match(empty.reason, /declare files/);
});
