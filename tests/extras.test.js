import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collectRoutes } from '../src/core/routes.js';
import { detectStacks, detectStacksDetailed } from '../src/core/stacks.js';
import { bench, tasksFor } from '../src/core/bench.js';
import { appendHistory, trend } from '../src/core/history.js';
import { secretScan } from '../src/core/scan.js';
import { emit } from '../src/core/emitters.js';
import { initProject } from '../src/core/init.js';
import { watch, watchStatus } from '../src/core/watch.js';
import { catalogYaml } from '../src/core/catalog-template.js';

const dir = () => mkdtemp(path.join(tmpdir(), 'nano-ex-'));

test('collectRoutes: laravel com rota multi-linha, dedup e arquivo', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'composer.json'), '{"require":{"laravel/framework":"^11"}}');
  await mkdir(path.join(root, 'routes'), { recursive: true });
  const php = "Route::get('/clientes', [ClienteController::class, 'index']);\nRoute::post(\n  '/clientes',\n  [ClienteController::class, 'store']\n);\nRoute::get('/clientes', 'dup');\n";
  await writeFile(path.join(root, 'routes/web.php'), php);
  const routes = await collectRoutes(root, await detectStacks(root));
  assert.equal(routes.length, 2);
  assert.ok(routes.every((r) => r.route === '/clientes'));
  assert.ok(routes[0].file.includes('routes/web.php'));
});

test('collectRoutes: cakephp connect multi-linha (bug do plano 21 deles)', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'composer.json'), '{"require":{"cakephp/cakephp":"^5"}}');
  await mkdir(path.join(root, 'config'), { recursive: true });
  await writeFile(path.join(root, 'config/routes.php'), "$routes->connect(\n  '/pedidos',\n  ['controller' => 'Pedidos']\n);\n");
  const routes = await collectRoutes(root, await detectStacks(root));
  assert.equal(routes.length, 1);
  assert.equal(routes[0].route, '/pedidos');
});

test('detectStacksDetailed: monorepo com apps de stacks diferentes', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n');
  await mkdir(path.join(root, 'apps/api'), { recursive: true });
  await mkdir(path.join(root, 'apps/web'), { recursive: true });
  await writeFile(path.join(root, 'apps/api/composer.json'), '{"require":{"laravel/framework":"^11"}}');
  await writeFile(path.join(root, 'apps/web/package.json'), '{"dependencies":{"vue":"^3"}}');
  const detailed = await detectStacksDetailed(root);
  const byDir = Object.fromEntries(detailed.map((d) => [d.dir, d.stacks]));
  assert.ok(byDir['.'].includes('node-monorepo'));
  assert.ok(byDir['apps/api'].includes('laravel'));
  assert.ok(byDir['apps/web'].includes('node-vue'));
});

test('bench: gera BENCH.md com tasks da stack + genéricas e protocolo', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'composer.json'), '{"require":{"laravel/framework":"^11"}}');
  const report = await bench(root);
  assert.ok(report.tasks >= 6);
  const md = await readFile(path.join(root, 'BENCH.md'), 'utf8');
  assert.match(md, /Fase A \(sem contexto\)/);
  assert.match(md, /Delta \(pp\)/);
  assert.match(md, /php-migration|Alterar banco/);
});

test('bench: tasksFor filtra por stack', () => {
  const generic = tasksFor(['generic']);
  const node = tasksFor(['node']);
  assert.ok(node.length > generic.length);
  assert.ok(node.some((t) => t.id === 'node-deps'));
  assert.ok(!generic.some((t) => t.id === 'node-deps'));
});

test('history: append e trend ▲', async () => {
  const root = await dir();
  await appendHistory(root, { score: 60, level: 2 });
  await appendHistory(root, { score: 85, level: 4 });
  const result = await trend(root, 'score');
  assert.equal(result.arrow, '▲');
  assert.equal(result.delta, 25);
  assert.equal(await trend(await dir(), 'score'), null);
});

test('secret scan: entropia pega token aleatório, ignora frase longa', async () => {
  const root = await dir();
  const random = 'k9J2mX8q' + 'L5pR3wN7' + 'vB4tY6hD' + '1cF0gZaS';
  await writeFile(path.join(root, 'config.js'), `const apiKey = '${random}';\n`);
  await writeFile(path.join(root, 'ok.js'), "const msg = 'esta-e-uma-frase-longa-e-legivel-sem-segredo';\n");
  const result = await secretScan(root);
  assert.ok(result.findings.some((f) => f.rule === 'high-entropy'));
  assert.ok(result.findings.every((f) => f.file === 'config.js'));
});

test('secret scan: lockfiles são ignorados', async () => {
  const root = await dir();
  const integrity = 'sha512-' + 'AbCdEf12' + 'GhIjKl34' + 'MnOpQr56' + 'StUvWx78';
  await writeFile(path.join(root, 'package-lock.json'), `{"integrity": "${integrity}"}`);
  assert.equal((await secretScan(root)).status, 'passed');
});

test('emitters: windsurf, zed e jetbrains emitidos com ide=all', async () => {
  const root = await dir();
  await emit(root, { ide: 'all' });
  for (const f of ['.windsurf/rules/nano.md', '.rules', '.junie/guidelines.md']) {
    await readFile(path.join(root, f), 'utf8');
  }
});

test('catalogYaml: gates da stack sobrescrevem defaults do pm', () => {
  const laravel = { id: 'laravel', gates: { test: 'php artisan test', lint: 'vendor/bin/pint --test' } };
  const yaml = catalogYaml('npm', laravel);
  assert.match(yaml, /command: php artisan test/);
  assert.match(yaml, /vendor\/bin\/pint/);
  assert.match(yaml, /stack: laravel/);
  assert.match(yaml, /npm install/);
  assert.doesNotMatch(yaml, /command: npm run test\n/);
});

test('init injeta gates da stack no commands.yml', async () => {
  const root = await dir();
  await writeFile(path.join(root, 'composer.json'), '{"require":{"laravel/framework":"^11"}}');
  await initProject(root, {});
  const yml = await readFile(path.join(root, '.nano/commands.yml'), 'utf8');
  assert.match(yml, /php artisan test/);
});

test('watch grava status consumível por watchStatus', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano/project.yml'), 'name: x\n');
  const watcher = await watch(root, () => {}, { debounceMs: 50 });
  watcher.close();
  const status = await watchStatus(root);
  assert.equal(status.running, true);
  assert.ok(['passed', 'failed'].includes(status.status));
});

test('i18n: language en muda cabeçalhos de OVERVIEW e MIGRATION', async () => {
  const root = await dir();
  await mkdir(path.join(root, '.nano'), { recursive: true });
  await writeFile(path.join(root, '.nano/project.yml'), 'project:\n  name: x\n  language: en\n');
  const { overview } = await import('../src/core/overview.js');
  const { assess } = await import('../src/core/assess.js');
  await overview(root);
  await assess(root);
  assert.match(await readFile(path.join(root, 'OVERVIEW.md'), 'utf8'), /## Summary/);
  assert.match(await readFile(path.join(root, 'MIGRATION.md'), 'utf8'), /Legacy → AI-First standard/);
});
