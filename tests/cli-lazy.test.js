// The CLI loads core modules per subcommand (src/cli/modules.js). These tests
// guard the two promises of that split: every loader resolves to a module that
// exports what main.js calls, and subcommands that used to share one static
// import list still run end to end (`graph` regressed once: `rest` undefined).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { load } from '../src/cli/modules.js';

const run = promisify(execFile);
const repo = fileURLToPath(new URL('..', import.meta.url));
const bin = fileURLToPath(new URL('../bin/nanoctl.js', import.meta.url));

test('cada loader da CLI resolve e expõe as funções que main.js chama', async () => {
  const source = await readFile(new URL('../src/cli/main.js', import.meta.url), 'utf8');
  const calls = [...source.matchAll(/call\('(\w+)', '(\w+)'/g)].map(([, key, fn]) => [key, fn]);
  assert.ok(calls.length > 30, 'main.js deveria despachar pelos loaders');
  for (const [key, fn] of calls) {
    assert.equal(typeof load[key], 'function', `loader ausente: ${key}`);
    assert.equal(typeof (await load[key]())[fn], 'function', `${key}.${fn} não existe`);
  }
});

test('graph impact pela CLI devolve os testes afetados', async () => {
  const { stdout } = await run(process.execPath, [bin, 'graph', 'impact', 'src/core/runtime.js', '--json'], { cwd: repo });
  const { graph } = JSON.parse(stdout);
  assert.equal(graph.target, 'src/core/runtime.js');
  assert.ok(graph.tests.includes('tests/runtime.test.js'));
});

test('main.js só importa estaticamente o necessário para help e o gate de edição', async () => {
  const source = await readFile(new URL('../src/cli/main.js', import.meta.url), 'utf8');
  const staticCore = [...source.matchAll(/^import .* from '\.\.\/core\/([\w-]+)\.js';$/gm)].map(([, name]) => name).sort();
  assert.deepEqual(staticCore, ['capabilities', 'edition']);
});
