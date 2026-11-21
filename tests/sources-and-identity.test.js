import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runCheck, createBaseline } from '../src/core/checks.js';
import { readBaseline, applyBaseline, writeBaseline } from '../src/core/baseline.js';
import { secretScan } from '../src/core/scan.js';
import { functionName } from '../src/core/analyzers/shared.js';
import { excludePaths } from '../src/core/policy.js';
import { gitRun } from '../src/core/git.js';

// Ported from the frozen `nano-flow` line (ADR 0008 §7 in the umbrella). The
// gitignore and submodule filtering already lived in `listFiles` here; what
// this suite adds is the policy `exclude` for committed build artifacts and the
// stable, name-based identity of a function violation.

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-sources-'));

function longFunction(name, size = 30) {
  const body = Array.from({ length: size }, (_, index) => `  const x${index} = ${index};`).join('\n');
  return `function ${name}() {\n${body}\n}\n`;
}

async function project() {
  const root = await dir();
  await mkdir(path.join(root, '.nano/policies'), { recursive: true });
  await writeFile(path.join(root, '.nano/project.yml'), 'project:\n  name: x\n');
  await writeFile(path.join(root, '.nano/commands.yml'), 'commands: {}\n');
  return root;
}

async function gitInit(root) {
  await gitRun(root, ['init', '-q']);
  await gitRun(root, ['config', 'user.email', 't@t']);
  await gitRun(root, ['config', 'user.name', 't']);
}

const failedNames = (check) => check.checks.filter((c) => c.status === 'failed').map((c) => c.name);

// Size violations only. A minimal test project fails `observability` and
// `neutrality` for not declaring them, which is unrelated to what is verified
// here.
const staticFailures = (check) => failedNames(check).filter((name) => /^(file|function):/.test(name));

test('gitignore: arquivo gerado e ignorado pelo git nao entra na analise do check', async () => {
  const root = await project();
  await gitInit(root);
  await writeFile(path.join(root, '.gitignore'), 'cache/\n');
  await mkdir(path.join(root, 'cache'), { recursive: true });
  await writeFile(path.join(root, 'cache/compiled.php'), `<?php\n${longFunction('gerada')}`);
  await writeFile(path.join(root, 'fonte.php'), `<?php\n${longFunction('minha')}`);

  const names = failedNames(await runCheck(root, { skipProjectCommands: true }));

  assert.ok(names.some((name) => name.includes('fonte.php')), 'fonte deveria ser analisada');
  assert.ok(!names.some((name) => name.includes('compiled.php')), 'arquivo ignorado pelo git nao deveria ser analisado');
});

// Real case (Laravel project with `admin/` and `site-web/` submodules): a path
// inside a submodule used to disable the `.gitignore` filter for the whole
// tree, and `.env` fell into the secret scan.
test('submodulo: caminho dentro dele nao derruba o filtro do gitignore do resto', async () => {
  const sub = await dir();
  await gitInit(sub);
  await writeFile(path.join(sub, 'outro.php'), `<?php\n${longFunction('doOutroRepo')}`);
  await gitRun(sub, ['add', '.']);
  await gitRun(sub, ['commit', '-qm', 'init']);

  const root = await project();
  await gitInit(root);
  await gitRun(root, ['-c', 'protocol.file.allow=always', 'submodule', 'add', sub, 'modulo']);
  await writeFile(path.join(root, '.gitignore'), 'cache/\n');
  await mkdir(path.join(root, 'cache'), { recursive: true });
  await writeFile(path.join(root, 'cache/compiled.php'), `<?php\n${longFunction('gerada')}`);
  await writeFile(path.join(root, 'fonte.php'), `<?php\n${longFunction('minha')}`);

  const names = failedNames(await runCheck(root, { skipProjectCommands: true }));

  assert.ok(names.some((name) => name.includes('fonte.php')), 'fonte deveria ser analisada');
  assert.ok(!names.some((name) => name.includes('compiled.php')), 'o gitignore deveria continuar valendo com submodulo na arvore');
  assert.ok(!names.some((name) => name.includes('outro.php')), 'codigo do submodulo e de outro repositorio e nao deveria ser analisado');
});

test('exclude na policy cobre artefato de build VERSIONADO, que o gitignore nao pega', async () => {
  const root = await project();
  await gitInit(root);
  await mkdir(path.join(root, 'public/js'), { recursive: true });
  await writeFile(path.join(root, 'public/js/app.js'), longFunction('bundle'));
  await writeFile(path.join(root, 'src.js'), longFunction('minha'));
  await writeFile(path.join(root, '.nano/policies/quality.yml'), 'exclude:\n  - "public/**"\nrules:\n  max_function_lines:\n    enabled: true\n    value: 20\n');

  const names = failedNames(await runCheck(root, { skipProjectCommands: true }));

  assert.ok(names.some((name) => name.includes('src.js')), 'fonte deveria ser analisada');
  assert.ok(!names.some((name) => name.includes('app.js')), 'artefato de build excluido nao deveria ser analisado');
});

test('secret-scan honra o exclude da policy e o gitignore', async () => {
  const root = await project();
  await gitInit(root);
  const key = `const k='${'AKIA' + 'ABCDEFGHIJKLMNOP'}';\n`;
  await writeFile(path.join(root, '.gitignore'), 'cache/\n');
  await mkdir(path.join(root, 'cache'), { recursive: true });
  await mkdir(path.join(root, 'public'), { recursive: true });
  await writeFile(path.join(root, 'cache/x.js'), key);
  await writeFile(path.join(root, 'public/bundle.js'), key);
  await writeFile(path.join(root, '.nano/policies/quality.yml'), 'exclude:\n  - "public/**"\nrules: {}\n');

  const scan = await secretScan(root);

  assert.equal(scan.status, 'passed', 'segredo em arquivo ignorado ou excluido nao deveria reprovar');
});

test('excludePaths aceita so lista de strings', () => {
  assert.deepEqual(excludePaths({ exclude: ['a/**', 3, null, 'b.js'] }), ['a/**', 'b.js']);
  assert.deepEqual(excludePaths({ exclude: '[]' }), []);
  assert.deepEqual(excludePaths(undefined), []);
});

test('IDENTIDADE ESTAVEL: inserir linhas acima da funcao nao ressuscita violacao aceita', async () => {
  const root = await project();
  await writeFile(path.join(root, 'app.js'), longFunction('grande'));
  await createBaseline(root);

  // What actually happened in use: a new guard above the function.
  await writeFile(path.join(root, 'app.js'), `const guarda = 1;\nconst outra = 2;\n${longFunction('grande')}`);
  const check = await runCheck(root, { skipProjectCommands: true });

  assert.deepEqual(staticFailures(check), [], 'violacao aceita voltou a reprovar so por mudar de linha');
});

test('assinatura antiga (por linha) continua sendo reconhecida', async () => {
  const root = await dir();
  await writeBaseline(root, ['function:legado.js:5']);
  const baseline = await readBaseline(root);
  const check = { name: 'function:legado.js:antiga', legacy: 'function:legado.js:5', status: 'failed' };

  const [applied] = applyBaseline([check], baseline);

  assert.equal(applied.status, 'passed');
  assert.equal(applied.baselined, true);
});

test('baseline novo grava a chave estavel, nao o numero de linha', async () => {
  const root = await project();
  await writeFile(path.join(root, 'app.js'), longFunction('minhaFuncao'));

  const created = await createBaseline(root);
  const accepted = JSON.parse(await readFile(created.file, 'utf8')).accepted;

  assert.ok(accepted.includes('function:app.js:minhaFuncao'), `esperava chave por nome, veio: ${accepted.join(', ')}`);
});

test('funcao anonima cai na linha, que e a unica identidade que ela tem', async () => {
  const root = await project();
  // Chained lambda: the line opens a block (`=> {`) and declares no name. `.cs`
  // goes to the fallback analyzer, which is where this shape is detected.
  const body = Array.from({ length: 30 }, (_, i) => `    var x${i} = ${i};`).join('\n');
  await writeFile(path.join(root, 'anon.cs'), `var t = fila\n  .Then(() => {\n${body}\n  });\n`);

  const names = staticFailures(await runCheck(root, { skipProjectCommands: true }));

  assert.ok(names.some((name) => /^function:anon\.cs:\d+$/.test(name)), `esperava chave por linha, veio: ${names.join(', ')}`);
});

test('functionName extrai nome nas linguagens suportadas', () => {
  assert.equal(functionName('function minhaFuncao() {'), 'minhaFuncao');
  assert.equal(functionName('    public function calcular($a) {'), 'calcular');
  assert.equal(functionName('def processar(self):'), 'processar');
  assert.equal(functionName('func Executar(ctx context.Context) error {'), 'Executar');
  assert.equal(functionName('const somar = (a, b) => {'), 'somar');
  assert.equal(functionName('  public static void main(String[] args) {'), 'main');
  assert.equal(functionName('=> {'), null);
});
