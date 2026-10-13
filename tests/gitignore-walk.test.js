import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listFiles } from '../src/core/fs.js';
import { gitRun } from '../src/core/git.js';
import { secretScan } from '../src/core/scan.js';
import { buildOverview } from '../src/core/overview.js';
import { isIgnored } from '../src/core/git.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-ignore-'));

async function write(root, rel, content) {
  const full = path.join(root, rel);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, content);
  return full;
}

// A Laravel project: storage/framework/views holds compiled Blade, which is
// generated, gitignored, and full of text that looks like whatever was in the
// template. The kernel used to scan it because the walk only knew four
// directory names and none of them was this one.
async function laravelProject() {
  const root = await dir();
  await write(root, '.gitignore', 'storage/\nvendor/\n.env\n');
  await write(root, 'app/Service.php', '<?php class Service {}\n');
  await write(root, 'storage/framework/views/a1b2c3.php', '<?php $key = "AKIAIOSFODNN7EXAMPLE";\n'); // nano:allow-secret
  await write(root, '.env', 'APP_KEY=base64:0000\n');
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']]) {
    await gitRun(root, args);
  }
  return root;
}

test('view Blade compilada e ignorada pelo git fica fora da varredura', async () => {
  const root = await laravelProject();
  const files = (await listFiles(root)).map((file) => path.relative(root, file).split(path.sep).join('/'));

  assert.ok(files.includes('app/Service.php'), 'código versionado continua na lista');
  assert.ok(!files.some((file) => file.startsWith('storage/')), `storage/ deveria estar fora: ${files.join(', ')}`);
  assert.ok(!files.includes('.env'), '.env ignorado não pode aparecer');
});

test('secret em view compilada nao vira achado; o mesmo arquivo versionado vira', async () => {
  const ignored = await secretScan(await laravelProject());
  assert.equal(ignored.status, 'passed');
  assert.equal(ignored.findings.filter((hit) => hit.file.includes('storage')).length, 0, 'a causa da #137');

  // The pair is what keeps the assertion above from passing vacuously: the same
  // content, at the same path, without the .gitignore line, is still found. What
  // changed is the kernel honouring what the project declared — not the detector
  // getting weaker.
  const root = await dir();
  await write(root, '.gitignore', '.env\n');
  await write(root, 'storage/framework/views/a1b2c3.php', '<?php $key = "AKIAIOSFODNN7EXAMPLE";\n'); // nano:allow-secret
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']]) {
    await gitRun(root, args);
  }
  const tracked = await secretScan(root);
  assert.equal(tracked.status, 'failed');
  assert.ok(tracked.findings.some((hit) => hit.file.includes('storage')));
});

test('arquivo novo ainda nao commitado continua sendo varrido', async () => {
  const root = await laravelProject();
  await write(root, 'app/New.php', '<?php class New_ {}\n');
  const files = (await listFiles(root)).map((file) => path.relative(root, file).split(path.sep).join('/'));
  // `--others --exclude-standard` covers what is untracked but not ignored. A
  // gate reading only the index would wave through exactly the new code.
  assert.ok(files.includes('app/New.php'));
});

// The real Laravel shape, and the one #137 reports: the ignore lives INSIDE the
// generated directory, with `*` and an exception for itself. Two things a rule
// at the root never exercises — the pattern only means anything relative to the
// file declaring it, and the directory still holds a tracked file (that very
// .gitignore), so pruning empty subtrees does not remove it.
test('gitignore aninhado com "*" mantem o diretorio e exclui o conteudo gerado', async () => {
  const root = await dir();
  await write(root, '.gitignore', '/vendor\n/node_modules\n');
  await write(root, 'app/Service.php', '<?php class Service {}\n');
  await write(root, 'storage/framework/views/.gitignore', '*\n!.gitignore\n');
  await write(root, 'storage/framework/views/7131ba576cbb12d4f76531f326ab8658.php', '<?php $k = "aGVsbG8gd29ybGQgdGhpcyBpcyBoaWdoIGVudHJvcHk=";\n'); // nano:allow-secret
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']]) {
    await gitRun(root, args);
  }

  const files = (await listFiles(root)).map((file) => path.relative(root, file).split(path.sep).join('/'));
  assert.ok(files.includes('app/Service.php'));
  assert.ok(files.includes('storage/framework/views/.gitignore'), 'o .gitignore versionado continua visível');
  assert.ok(!files.some((file) => file.endsWith('.php') && file.startsWith('storage/')), `blade compilada fora: ${files.join(', ')}`);

  const scan = await secretScan(root);
  assert.equal(scan.status, 'passed', 'o high-entropy da #137');
});

test('a arvore do overview omite o que o projeto ignora', async () => {
  const root = await laravelProject();
  const lines = (await buildOverview(root)).tree;
  assert.ok(lines.includes('app/'), `diretório de código continua na árvore: ${lines.join(', ')}`);
  assert.ok(!lines.some((line) => line.startsWith('storage/')), `storage/ não deveria aparecer: ${lines.join(', ')}`);
});

test('isIgnored responde sem tratar "nao ignorado" como falha transitoria', async () => {
  const root = await laravelProject();
  // `check-ignore` exits 1 with empty stderr to say "not ignored". gitRun reads
  // silence as an unstable process, so without the exception this call would
  // spend eight attempts to answer no.
  const before = Date.now();
  assert.equal(await isIgnored(root, 'app/Service.php'), false);
  assert.equal(await isIgnored(root, 'storage/framework/views/a1b2c3.php'), true);
  assert.ok(Date.now() - before < 3000, 'não pode estar em loop de retry');
});

test('fora de repositorio git o walk continua funcionando pela lista de nomes', async () => {
  const root = await dir();
  await write(root, 'src/index.js', 'export const a = 1;\n');
  await write(root, 'node_modules/dep/index.js', 'module.exports = 1;\n');
  await write(root, 'build/out.js', 'var x = 1;\n');

  const files = (await listFiles(root)).map((file) => path.relative(root, file).split(path.sep).join('/'));
  assert.ok(files.includes('src/index.js'));
  assert.ok(!files.some((file) => file.startsWith('node_modules/')), 'o piso vale sem git');
  // With no git there is no way to know build/ is generated. The kernel degrades
  // instead of stopping, and that loss is the price of working offline
  // (ADR 0005 §13).
  assert.ok(files.includes('build/out.js'));
});

test('node_modules nao versionado no gitignore ainda assim fica fora', async () => {
  const root = await dir();
  await write(root, '.gitignore', '.env\n');
  await write(root, 'index.js', 'export const a = 1;\n');
  await write(root, 'node_modules/dep/index.js', 'module.exports = 1;\n');
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']]) {
    await gitRun(root, args);
  }
  const files = (await listFiles(root)).map((file) => path.relative(root, file).split(path.sep).join('/'));
  // Git lists node_modules here because the project forgot to ignore it. The
  // kernel's floor refuses it anyway: walking a dependency tree is too expensive
  // to depend on the project having got its configuration right.
  assert.ok(!files.some((file) => file.startsWith('node_modules/')));
  assert.ok(files.includes('index.js'));
});

// A project with a git submodule (gitlink, mode 160000, in the index) and an
// ignored virtualenv. `git check-ignore --stdin` aborts the WHOLE batch with
// exit 128 ("Pathspec '...' is in submodule '...'") when any path lies inside a
// submodule, and a per-path ignore query that degrades to "nothing ignored"
// then scans .venv/. An embedded repo plus `git add` writes the same gitlink as
// `git submodule add`, without depending on clone or the file protocol.
async function projectWithSubmodule() {
  const root = await dir();
  await write(root, '.gitignore', '.venv/\n');
  await write(root, 'src/index.js', 'export const a = 1;\n');
  await write(root, '.venv/lib/site.js', `const k = '${'AKIA' + 'IOSFODNN7EXAMPLE'}';\n`);
  const sub = path.join(root, 'third_party/lib');
  await write(sub, 'vendor.js', `const k = '${'AKIA' + 'IOSFODNN7EXAMPLE'}';\n`);
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']]) {
    await gitRun(sub, args);
  }
  for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']]) {
    await gitRun(root, args);
  }
  return root;
}

test('submodulo nao desliga a filtragem por .gitignore nem entra na varredura', async () => {
  const root = await projectWithSubmodule();
  const files = (await listFiles(root)).map((file) => path.relative(root, file).split(path.sep).join('/'));

  assert.ok(files.includes('src/index.js'), `código do projeto continua na lista: ${files.join(', ')}`);
  assert.ok(!files.some((file) => file.startsWith('.venv/')), `.venv/ ignorado não pode aparecer: ${files.join(', ')}`);
  // Submodule content is third-party code with its own repository and gates —
  // the same class as vendor/.
  assert.ok(!files.some((file) => file.startsWith('third_party/')), `conteúdo de submódulo fora: ${files.join(', ')}`);

  const scan = await secretScan(root);
  assert.equal(scan.status, 'passed', 'segredo em .venv/ ou no submódulo não pode reprovar');
});
