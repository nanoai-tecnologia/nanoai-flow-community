import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { catalogYaml } from '../src/core/catalog-template.js';
import { parseYaml } from '../src/core/yaml.js';
import { STACK_DEFS } from '../src/core/stack-defs.js';
import { checkAdvisories } from '../src/core/check-advisories.js';
import { doctorScore } from '../src/core/doctor.js';
import { assess } from '../src/core/assess.js';
import { generateReceipt } from '../src/core/receipt.js';

// spec 004: catalog template and check performance advisories.

async function projectWith(commandsYml, qualityYml) {
  const dir = await mkdtemp(path.join(tmpdir(), 'nano-advice-'));
  await mkdir(path.join(dir, '.nano', 'policies'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'commands.yml'), commandsYml);
  if (qualityYml) await writeFile(path.join(dir, '.nano', 'policies', 'quality.yml'), qualityYml);
  return dir;
}

const MIN_COV_ON = 'rules:\n  min_coverage:\n    enabled: true\n    minimum: 80\n';

// --- template -----------------------------------------------------------------

test('catalogYaml: check paralelo sem test+coverage juntos', () => {
  const catalog = parseYaml(catalogYaml('npm', null));
  assert.equal(catalog.commands.check.parallel, true);
  assert.deepEqual(catalog.commands.check.composed_of, ['lint', 'typecheck', 'coverage', 'build']);
  assert.ok(catalog.commands.test, 'test segue no catálogo para o loop local');
});

test('catalogYaml: stack python sugere pytest -n auto como comentário e tem gate coverage', () => {
  const python = STACK_DEFS.find((def) => def.id === 'python');
  const yaml = catalogYaml(null, python);
  assert.match(yaml, /# dica: pytest -n auto/);
  const catalog = parseYaml(yaml);
  assert.equal(catalog.commands.test.command, 'pytest');
  assert.match(catalog.commands.coverage.command, /^pytest --cov/);
  assert.doesNotMatch(catalog.commands.test.command, /-n auto/); // suggestion, not default
});

test('catalogYaml: stack JS mantém defaults (sem dica)', () => {
  const node = STACK_DEFS.find((def) => def.id === 'node');
  assert.doesNotMatch(catalogYaml('npm', node), /# dica/);
});

// --- advisories (doctor/assess) -------------------------------------------------

const LEGACY_CATALOG = `commands:
  lint:
    command: node -e "0"
    safe: true
  test:
    command: node -e "0"
    safe: true
  coverage:
    command: node -e "0"
    safe: true
  check:
    composed_of:
      - lint
      - test
      - coverage
`;

test('advisories: suíte 2× e check serial com >=3 filhos', async () => {
  const dir = await projectWith(LEGACY_CATALOG);
  const ids = (await checkAdvisories(dir)).map((item) => item.id);
  assert.deepEqual(ids, ['check-duplicate-suite', 'check-serial']);
});

test('advisories: test no check + gate min_coverage também conta como 2×', async () => {
  const catalog = LEGACY_CATALOG.replace('      - lint\n      - test\n      - coverage\n', '      - test\n');
  const dir = await projectWith(catalog, MIN_COV_ON);
  const [advisory] = await checkAdvisories(dir);
  assert.equal(advisory.id, 'check-duplicate-suite');
  assert.match(advisory.message, /test e coverage/);
});

test('advisories: mesmo shell em duas etapas é duplicação', async () => {
  const catalog = `${LEGACY_CATALOG}  again:\n    command: node -e "0"\n    safe: true\n`.replace('      - coverage\n', '      - coverage\n      - again\n');
  const dir = await projectWith(catalog);
  const [advisory] = await checkAdvisories(dir);
  assert.match(advisory.message, /mesmo comando/);
});

test('advisories: catálogo do template não gera aviso', async () => {
  const dir = await projectWith(catalogYaml('npm', null));
  assert.deepEqual(await checkAdvisories(dir), []);
});

test('advisories: sem check composto não há aviso', async () => {
  const dir = await projectWith('commands:\n  check:\n    command: node -e "0"\n    safe: true\n');
  assert.deepEqual(await checkAdvisories(dir), []);
});

test('doctor expõe advisories fora do score; assess lista como low', async () => {
  const dir = await projectWith(LEGACY_CATALOG);
  const score = await doctorScore(dir);
  assert.equal(score.advisories.length, 2);
  assert.ok(!score.missing.some((item) => /suíte|série/.test(item.item)));
  const report = await assess(dir, { write: false });
  const performance = report.items.filter((item) => item.kind === 'desempenho');
  assert.equal(performance.length, 2);
  assert.ok(performance.every((item) => item.severity === 'low'));
});

// Spec 007 C3: require_signature stays a human decision; the doctor suggests it.
test('doctor sugere require_signature, com os passos, quando o último receipt não tem assinatura', async () => {
  const dir = await projectWith('commands:\n  check:\n    command: node -e "0"\n    safe: true\n');
  assert.deepEqual((await doctorScore(dir)).advisories, [], 'sem receipt não há aviso');
  const { summary } = await generateReceipt(dir, { check: { status: 'passed', projectCommandsRun: false, capabilities: {}, checks: [] } });
  const [advisory] = (await doctorScore(dir)).advisories;
  assert.equal(advisory.id, 'receipt-unsigned');
  for (const step of [/ssh-keygen -t ed25519/, /allowed_signers/, /namespaces="nano-receipt"/, /sign: ssh/, /require_signature: true/, /receipt verify/]) assert.match(advisory.fix, step);
  const report = await assess(dir, { write: false });
  assert.ok(report.items.some((item) => item.kind === 'segurança' && item.severity === 'low'));
  await mkdir(path.join(dir, '.nano', 'receipts', 'sig'), { recursive: true });
  await writeFile(path.join(dir, '.nano', 'receipts', 'sig', `${summary.receiptId}.sig`), 'x');
  assert.deepEqual((await doctorScore(dir)).advisories, [], 'receipt assinado não gera aviso');
  await writeFile(path.join(dir, '.nano', 'project.yml'), 'name: x\nreceipt:\n  require_signature: true\n');
  await rm(path.join(dir, '.nano', 'receipts', 'sig'), { recursive: true });
  assert.deepEqual((await doctorScore(dir)).advisories, [], 'com require_signature ligado o verify já cobra');
});
